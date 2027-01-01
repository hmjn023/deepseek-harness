/**
 * React renderer for declarative slots. Per-entry bindings enforce child
 * authorization, and entry boundaries contain registrant failures.
 */
import {
  Component, createContext, createRef, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type FC, type ReactNode,
} from 'react'
import { createEffect, createMemo, type Accessor } from 'solid-js'
import { createProjection } from './solid-leaf.ts'
import { createRoot } from 'react-dom/client'
import type { RootErrorCapture } from './root-errors.ts'
import { createPortal, flushSync } from 'react-dom'
import {
  SlotOwnershipError, StaleAuthorizationError, standardHookPropName,
  type ChainRenderOpts, type HocRenderOpts, type HostObservable, type KeyedStandardSource, type LocaleFace,
  type RenderFactorySlot, type RenderOpts,
  type ScopedStandardSourceBinding, type SessionAreaProps, type SessionProviderComponent, type SlotRenderer,
  type SlotEntryDef, type SlotRendererHost, type SlotScope, type SlotScopeAdapter, type SlotSpec, type StandardSourceBinding,
  type StoredEntry, type StoredFactory,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  HostContext, RootStandardProvider, ScopeBindingProvider, ScopeProvider,
  keyedObservableHook, maybeObservableHook, observableHook, useHost, useRootBinding,
  useScopeBinding,
} from './bindings.tsx'
import { localeSeat, noLocale } from './locale.ts'
import { selectSlotRows } from './slot-selection.ts'
import { bindSolidSelector } from './solid-selector.ts'
import { hasSolidViews, isSolidEntry, mountSolidSlot, type SolidOutletInput } from './solid-slot.solid.tsx'
import { registryVersion } from './snapshot.ts'
import { SlotAssemblyError } from './errors.ts'

type InjectedProps = Record<string, unknown>
type SlotAnchorTag = 'div' | 'span'

type SlotHookFactory = (standard: InjectedProps, hookContext: unknown) => unknown
type SlotHookFactories = Readonly<Record<string, SlotHookFactory>>

interface BoundSlotInject {
  readonly props: InjectedProps
  readonly slotHookFactories?: SlotHookFactories | undefined
}

/** Type-erased outlet options: every kind's dispatch fields, validated by the typed render shares. */
type OutletOpts = RenderOpts & ChainRenderOpts & Partial<HocRenderOpts>

type RenderSlotBinding = (key: string, owner: object, opts?: OutletOpts) => ReactNode

type RenderSlotChainBinding = (key: string, owner: object, opts?: ChainRenderOpts) => ReactNode

type FactoryRenderOwner = StoredEntry | StoredFactory
const factoryRenderCache = new WeakMap<FactoryRenderOwner, RenderFactorySlot>()

function boundRenderFactorySlot(caller: FactoryRenderOwner): RenderFactorySlot {
  let render = factoryRenderCache.get(caller)
  if (render !== undefined) return render
  render = ((name: string, props: object, options?: {
    slots?: Readonly<Record<string, FC<InjectedProps>>>
    fallback?: ReactNode
  }) => (
    <FactoryOutlet
      name={name}
      inputProps={props}
      slots={options?.slots}
      fallback={options?.fallback}
      caller={caller}
    />
  )) as RenderFactorySlot
  factoryRenderCache.set(caller, render)
  return render
}

/**
 * Per-entry renderSlot bindings. The binding is identity-stable per entry
 * (memoized components must not resubscribe on unrelated re-renders) and dies
 * with the entry: a retained closure calling after the entry's disposal hits
 * the in-ledger check and throws.
 */
const renderSlotCache = new WeakMap<StoredEntry, RenderSlotBinding>()

function boundRenderSlot(host: SlotRendererHost, entry: StoredEntry): RenderSlotBinding {
  let binding = renderSlotCache.get(entry)
  if (!binding) {
    binding = (key, owner, opts) => {
      if (!host.isLive(entry)) {
        throw new StaleAuthorizationError(`renderSlot('${key}') from a disposed registration`)
      }
      // Plain-JS backstop; typed callers are narrowed to the declared keys.
      const declared = entry.children?.[key]
      if (declared === undefined) {
        throw new SlotOwnershipError(`slot '${key}' is not declared by this entry's children`)
      }
      if (declared.kind === 'chain') {
        throw new SlotOwnershipError(`slot '${key}' is declared 'chain' — use renderSlotChain`)
      }
      return <SlotOutlet slotKey={key} ownerProps={owner} opts={opts} declaredInline={declared.inline === true} moduleName={entry.module ?? ''} />
    }
    renderSlotCache.set(entry, binding)
  }
  return binding
}

/**
 * Per-entry renderSlotChain bindings: identity-stable per entry (same cache
 * axis as renderSlot — a per-frame dispatch must not rebuild the binding) and
 * dead with the entry. The chain-kind check is the plain-JS backstop twin of
 * the declaration check; typed callers are narrowed to chain keys.
 */
const renderSlotChainCache = new WeakMap<StoredEntry, RenderSlotChainBinding>()

function boundRenderSlotChain(host: SlotRendererHost, entry: StoredEntry): RenderSlotChainBinding {
  let binding = renderSlotChainCache.get(entry)
  if (!binding) {
    binding = (key, owner, opts) => {
      if (!host.isLive(entry)) {
        throw new StaleAuthorizationError(`renderSlotChain('${key}') from a disposed registration`)
      }
      const declared = entry.children?.[key]
      if (declared === undefined) {
        throw new SlotOwnershipError(`slot '${key}' is not declared by this entry's children`)
      }
      if (declared.kind !== 'chain') {
        throw new SlotOwnershipError(`slot '${key}' is declared '${declared.kind}', not 'chain' — use renderSlot`)
      }
      return <SlotOutlet slotKey={key} ownerProps={owner} opts={opts} declaredInline={declared.inline === true} moduleName={entry.module ?? ''} />
    }
    renderSlotChainCache.set(entry, binding)
  }
  return binding
}

/** A Factory's child-slot methods: `renderSlot`, and `renderSlotChain` when it declares a chain child. */
interface FactoryChildKit {
  renderSlot: RenderSlotBinding
  renderSlotChain?: RenderSlotBinding
}

/**
 * By Factory, then by the Factory or caller registration that supplies the Components calling the methods.
 * `chain` records once per Factory whether it declares a chain child.
 */
const factoryChildKits = new WeakMap<StoredFactory, {
  chain: boolean
  bySupplier: WeakMap<FactoryRenderOwner, FactoryChildKit>
}>()

/**
 * Child-slot methods for the Components `supplier` provides to a Factory: the Factory for its own Component
 * and fallback locals, an occurrence's caller for a local it selected. The Factory's declarations authorize
 * each call; the fallback and children a call passes belong to `supplier` wherever the outlet renders.
 */
function factoryChildKit(host: SlotRendererHost, definition: StoredFactory, supplier: FactoryRenderOwner): FactoryChildKit | undefined {
  const children = definition.children
  if (children === undefined) return undefined
  let cached = factoryChildKits.get(definition)
  if (cached === undefined) {
    cached = { chain: Object.values(children).some(spec => spec.kind === 'chain'), bySupplier: new WeakMap() }
    factoryChildKits.set(definition, cached)
  }
  let kit = cached.bySupplier.get(supplier)
  if (kit !== undefined) return kit
  const moduleName = supplier.module ?? ''
  kit = {
    renderSlot: (key, owner, opts) => {
      if (!host.isFactoryLive(definition)) {
        throw new StaleAuthorizationError(`renderSlot('${key}') from a disposed Factory`)
      }
      const declared = children[key]
      if (declared === undefined) throw new SlotOwnershipError(`slot '${key}' is not declared by this Factory`)
      if (declared.kind === 'chain') throw new SlotOwnershipError(`slot '${key}' is declared 'chain' — use renderSlotChain`)
      return <SlotOutlet slotKey={key} ownerProps={owner} opts={opts} declaredInline={declared.inline === true} moduleName={moduleName} />
    },
  }
  if (cached.chain) {
    kit.renderSlotChain = (key, owner, opts) => {
      if (!host.isFactoryLive(definition)) {
        throw new StaleAuthorizationError(`renderSlotChain('${key}') from a disposed Factory`)
      }
      const declared = children[key]
      if (declared === undefined) throw new SlotOwnershipError(`slot '${key}' is not declared by this Factory`)
      if (declared.kind !== 'chain') {
        throw new SlotOwnershipError(`slot '${key}' is declared '${declared.kind}', not 'chain' — use renderSlot`)
      }
      return <SlotOutlet slotKey={key} ownerProps={owner} opts={opts} declaredInline={declared.inline === true} moduleName={moduleName} />
    }
  }
  cached.bySupplier.set(supplier, kit)
  return kit
}

/**
 * Inject results cache: root entries per entry, session entries per
 * (entry x scope binding). WeakMap keys are entry/binding objects (both
 * identity-stable per registration/session scope), so cache lifetime rides
 * the same axes as the values it memoizes.
 */
const rootInjectCache = new WeakMap<StoredEntry, InjectedProps>()
const sessionInjectCache = new WeakMap<StoredEntry, WeakMap<StandardSourceBinding, InjectedProps>>()
const sessionMaybeInjectCache = new WeakMap<StoredEntry, WeakMap<StandardSourceBinding, InjectedProps>>()

const EMPTY_INJECTED_PROPS: InjectedProps = {}

function runInject(
  entry: Pick<StoredEntry, 'inject'>,
  binding: StandardSourceBinding | undefined,
  actions: object | undefined,
): InjectedProps {
  const inject = entry.inject
  if (!inject) return EMPTY_INJECTED_PROPS
  // Declaration-derived positional arguments: sessionId for session scope,
  // baked actions when a store is declared.
  const args: unknown[] = []
  if (binding !== undefined) args.push(binding.key)
  if (actions !== undefined) args.push(actions)
  return bindInjectSources((inject as (...args: unknown[]) => InjectedProps)(...args), 'component' in entry && isSolidEntry(entry))
}

/** Bind one entry-owned inject face on its existing cache axis. */
function bindInjectSources(face: InjectedProps, solid = false): InjectedProps {
  const sources = face['hooks']
  const keyedSources = face['keyedHooks']
  if (sources === undefined && keyedSources === undefined) return face
  const { hooks: _hooks, keyedHooks: _keyedHooks, ...rest } = face
  const bound: InjectedProps = rest
  for (const [name, source] of Object.entries(
    (sources ?? {}) as Record<string, HostObservable<unknown>>,
  )) {
    const hookName = standardHookPropName(name)
    if (solid) bound[`select${hookName.slice(3)}`] = bindSolidSelector(() => source)
    bound[hookName] = observableHook(source)
  }
  for (const [name, source] of Object.entries(
    (keyedSources ?? {}) as Record<string, KeyedStandardSource>,
  )) {
    const hookName = standardHookPropName(name)
    bound[hookName] = keyedObservableHook(source)
  }
  return bound
}

const slotInjectCache = new WeakMap<object, BoundSlotInject>()
const EMPTY_SLOT_INJECT: BoundSlotInject = { props: EMPTY_INJECTED_PROPS }

/** Normalize one dispatcher-owned inject face by its stable object identity. */
function cachedSlotInject(face: object | undefined): BoundSlotInject {
  if (face === undefined) return EMPTY_SLOT_INJECT
  let bound = slotInjectCache.get(face)
  if (bound !== undefined) return bound
  const definitions = (face as InjectedProps)['hooks']
  if (definitions === undefined) {
    bound = { props: face as InjectedProps }
    slotInjectCache.set(face, bound)
    return bound
  }
  const { hooks: _hooks, ...rest } = face as InjectedProps
  const props: InjectedProps = rest
  let factories: Record<string, SlotHookFactory> | undefined
  for (const [name, definition] of Object.entries(definitions as Record<string, unknown>)) {
    const hookName = standardHookPropName(name)
    if (typeof definition === 'function') {
      factories ??= {}
      factories[name] = definition as SlotHookFactory
    } else {
      props[hookName] = observableHook(definition as HostObservable<unknown>)
    }
  }
  bound = factories === undefined
    ? { props }
    : { props, slotHookFactories: factories }
  slotInjectCache.set(face, bound)
  return bound
}

/** Bind deferred slot-level factories for one stable renderSlot occurrence. */
function bindSlotHookFactories(
  factories: SlotHookFactories,
  standard: InjectedProps,
  hookContext: unknown,
): InjectedProps {
  const hooks: InjectedProps = {}
  for (const [name, factory] of Object.entries(factories)) {
    const hookName = standardHookPropName(name)
    hooks[hookName] = factory(standard, hookContext)
  }
  return hooks
}

function cachedRootInject(entry: StoredEntry, actions: object | undefined): InjectedProps {
  let props = rootInjectCache.get(entry)
  if (!props) {
    props = runInject(entry, undefined, actions)
    rootInjectCache.set(entry, props)
  }
  return props
}

function cachedSessionInject(entry: StoredEntry, binding: StandardSourceBinding, actions: object | undefined): InjectedProps {
  let perBinding = sessionInjectCache.get(entry)
  if (!perBinding) {
    perBinding = new WeakMap()
    sessionInjectCache.set(entry, perBinding)
  }
  let props = perBinding.get(binding)
  if (!props) {
    props = runInject(entry, binding, actions)
    perBinding.set(binding, props)
  }
  return props
}

function cachedSessionMaybeInject(
  entry: StoredEntry,
  binding: StandardSourceBinding,
  actions: object | undefined,
): InjectedProps {
  let perBinding = sessionMaybeInjectCache.get(entry)
  if (!perBinding) {
    perBinding = new WeakMap()
    sessionMaybeInjectCache.set(entry, perBinding)
  }
  let props = perBinding.get(binding)
  if (!props) {
    props = runInject(entry, binding, actions)
    perBinding.set(binding, props)
  }
  return props
}

function useLocaleRevision(face: LocaleFace | undefined): number {
  return observableHook(face ?? noLocale)(snapshot => snapshot.revision)
}

/**
 * Key the error boundary by registration identity. A new winner must not inherit the previous winner's
 * crash state, even when both occupy the same outlet.
 */
let nextEntryKey = 0
const entryKeys = new WeakMap<StoredEntry, number>()

function entryKeyOf(entry: StoredEntry): number {
  let key = entryKeys.get(entry)
  if (key === undefined) {
    key = nextEntryKey++
    entryKeys.set(entry, key)
  }
  return key
}

let nextSessionGenerationKey = 0
const sessionGenerationKeys = new WeakMap<object, number>()

function sessionGenerationKeyOf(binding: ScopedStandardSourceBinding): number {
  let key = sessionGenerationKeys.get(binding.ctx)
  if (key === undefined) {
    key = nextSessionGenerationKey++
    sessionGenerationKeys.set(binding.ctx, key)
  }
  return key
}

/**
 * An error thrown by the content a hoc layer wraps. Layer boundaries pass it
 * through untouched, so content failures never retire or blame a layer; the
 * hoc outlet rethrows the original error to the boundaries above it.
 */
class HocContentError extends Error {
  readonly original: unknown
  constructor(original: unknown) {
    super('hoc slot content failed', { cause: original })
    this.original = original
  }
}

/** Wrap the content inside one hoc layer: its errors leave as {@link HocContentError}. */
class HocContentBoundary extends Component<{ children: ReactNode }> {
  static getDerivedStateFromError(error: unknown): never {
    throw error instanceof HocContentError ? error : new HocContentError(error)
  }
  override render(): ReactNode {
    return this.props.children
  }
}

/** Surround a hoc slot's composed layers: content errors continue upward as their original error. */
class HocOutletBoundary extends Component<{ children: ReactNode }> {
  static getDerivedStateFromError(error: unknown): never {
    throw error instanceof HocContentError ? error.original : error
  }
  override render(): ReactNode {
    return this.props.children
  }
}

/**
 * Contain a failing entry without hiding assembly errors. Report each crash. Shadowing entries yield
 * to a surviving registration, while a failed wrapper keeps its inner content for this mount.
 */
class SlotErrorBoundary extends Component<
  {
    slotKey: string
    anchor?: SlotAnchorTag
    crashed?: ReactNode
    onEntryError: (error: unknown) => void
    children: ReactNode
  }, { failed: boolean }
> {
  override state = { failed: false }
  static getDerivedStateFromError(error: unknown): { failed: boolean } {
    if (error instanceof SlotAssemblyError || error instanceof HocContentError) throw error
    return { failed: true }
  }
  override componentDidCatch(error: unknown): void {
    console.error(`slot entry crashed in '${this.props.slotKey}':`, error)
    this.props.onEntryError(error)
  }
  override render(): ReactNode {
    const Anchor = this.props.anchor ?? 'div'
    if (this.state.failed) {
      return this.props.crashed === undefined ? <Anchor data-plugin="" data-slot-error={this.props.slotKey} /> : this.props.crashed
    }
    return this.props.children
  }
}

/** Contain one Factory occurrence without retiring the shared definition. */
/* jscpd:ignore-start */
class FactoryErrorBoundary extends Component<
  { name: string; anchor: SlotAnchorTag; onEntryError: (error: unknown) => void; children: ReactNode }, { failed: boolean }
> {
  override state = { failed: false }
  static getDerivedStateFromError(error: unknown): { failed: boolean } {
    if (error instanceof SlotAssemblyError) throw error
    return { failed: true }
  }
  override componentDidCatch(error: unknown): void {
    console.error(`slot factory occurrence crashed in '${this.props.name}':`, error)
    this.props.onEntryError(error)
  }
  override render(): ReactNode {
    const { anchor: Anchor, name, children } = this.props
    return this.state.failed ? <Anchor data-plugin="" data-factory-error={name} /> : children
  }
}
/* jscpd:ignore-end */

const rootStandardCache = new WeakMap<StandardSourceBinding, InjectedProps>()
const sessionStandardCache = new WeakMap<StandardSourceBinding, WeakMap<StandardSourceBinding, InjectedProps>>()
const sessionMaybeStandardCache = new WeakMap<StandardSourceBinding, WeakMap<StandardSourceBinding, InjectedProps>>()

/** Materialize one binding into stable framework Hook and plain-prop seats. */
function materializeStandardBinding(
  binding: StandardSourceBinding,
  optional: boolean,
  defaultKey?: string,
): InjectedProps {
  const standard: InjectedProps = { ...binding.props }
  for (const [name, source] of Object.entries(binding.hooks)) {
    if (source === undefined && !optional) {
      throw new SlotAssemblyError(`strict standard hook '${name}' has no source`)
    }
    standard[standardHookPropName(name)] = optional
      ? maybeObservableHook(source)
      : observableHook(source as HostObservable<unknown>)
  }
  for (const [name, source] of Object.entries(binding.keyedHooks)) {
    if (source === undefined && !optional) {
      throw new SlotAssemblyError(`strict keyed standard hook '${name}' has no source resolver`)
    }
    standard[standardHookPropName(name)] = keyedObservableHook(source, defaultKey)
  }
  return standard
}

/** Stable official-props object used by contextual Hook factories. */
function standardProps(
  scope: SlotScope,
  rootBinding: StandardSourceBinding,
  scopeBinding: StandardSourceBinding | undefined,
): InjectedProps {
  let root = rootStandardCache.get(rootBinding)
  if (root === undefined) {
    root = materializeStandardBinding(rootBinding, false)
    rootStandardCache.set(rootBinding, root)
  }
  if (scope === 'root') return root
  if (scopeBinding === undefined) throw new SlotAssemblyError(`scope '${scope}' rendered without a standard-source binding`)
  const cache = scope === 'session' ? sessionStandardCache : sessionMaybeStandardCache
  let perScope = cache.get(rootBinding)
  if (perScope === undefined) {
    perScope = new WeakMap()
    cache.set(rootBinding, perScope)
  }
  let standard = perScope.get(scopeBinding)
  if (standard !== undefined) return standard
  standard = {
    ...materializeStandardBinding(rootBinding, false, scopeBinding.key),
    ...materializeStandardBinding(scopeBinding, scope === 'session-maybe'),
  }
  perScope.set(scopeBinding, standard)
  return standard
}

const scopeAreaCache = new WeakMap<SlotScopeAdapter, SessionProviderComponent>()

/** Bind one domain-owned scope area renderer to the current scope binding. */
function scopeAreaProvider(adapter: SlotScopeAdapter): SessionProviderComponent {
  let Provider = scopeAreaCache.get(adapter)
  if (Provider !== undefined) return Provider
  if (adapter.renderArea === undefined) {
    throw new SlotAssemblyError("scope 'session' adapter does not provide its area renderer")
  }
  const renderArea = adapter.renderArea.bind(adapter)
  Provider = function ScopeAreaProvider(props: SessionAreaProps): ReactNode {
    const inherited = useScopeBinding()
    const explicit = Object.hasOwn(props, 'session')
    const source = adapter.bindingSource(props.session)
    const resolved = observableHook(source)(value => value)
    const binding = explicit ? resolved : inherited
    return (
      <ScopeBindingProvider binding={binding}>
        {renderArea(binding, props)}
      </ScopeBindingProvider>
    )
  }
  scopeAreaCache.set(adapter, Provider)
  return Provider
}

/**
 * Bind observable hooks once per source for both scopes. Rebuilding the props object must leave
 * subscriptions stable. Hosts provide raw observables and the renderer owns React hooks.
 */
function standardKit(
  host: SlotRendererHost,
  entry: StoredEntry,
  scope: SlotScope,
  rootBinding: StandardSourceBinding,
  scopeBinding: StandardSourceBinding | undefined,
): {
  kit: InjectedProps
  standard: InjectedProps
  actions: object | undefined
} {
  const standard = standardProps(scope, rootBinding, scopeBinding)
  const kit: InjectedProps = { ...standard, renderFactorySlot: boundRenderFactorySlot(entry) }
  if (entry.locale !== undefined) {
    const face = host.locale
    // Loud assembly failure: locale is immediately-tier infrastructure; a
    // declared namespace with no installed face is a miswired composition.
    if (face === undefined) {
      throw new SlotAssemblyError(
        `entry declares locale namespace '${entry.locale}' but no locale face is installed (locale plugin missing from the composition?)`)
    }
    kit['t'] = localeSeat(face, entry.locale)
  }
  const scopedStoreBinding = scopeBinding?.key === undefined
    ? undefined
    : scopeBinding as ScopedStandardSourceBinding
  const store = host.storeOf(entry, scopedStoreBinding)
  if (store !== undefined) {
    // The instance IS an observable snapshot source (contract getSnapshot/
    // subscribe); the useStore hook binds here, cached per instance.
    kit['useStore'] = observableHook(store)
    kit['actions'] = store.actions
  }
  if (isSolidEntry(entry)) {
    // Carry raw sources through the compatibility boundary for inline and fallback outlets.
    // The bridge consumes this private field before handing business props to the view.
    kit['__solidSources'] = { hooks: {
      ...rootBinding.hooks, ...scopeBinding?.hooks, ...(store ? { store } : {}),
    } }
  }
  if (entry.children !== undefined) {
    kit['renderSlot'] = boundRenderSlot(host, entry)
    // renderSlotChain rides the same declaration source: only entries whose
    // children include a chain-kind slot receive the chain dispatch seat.
    if (Object.values(entry.children).some(spec => spec.kind === 'chain')) {
      kit['renderSlotChain'] = boundRenderSlotChain(host, entry)
    }
    // The session owner supplies area semantics; the renderer only binds its
    // adapter to the current generic scope source.
    if (Object.values(entry.children).some(spec => spec.scope !== 'root')) {
      const adapter = host.scope('session')
      if (adapter === undefined) {
        throw new SlotAssemblyError("entry declares a session child without an installed 'session' scope adapter")
      }
      kit['SessionProvider'] = scopeAreaProvider(adapter)
    }
  }
  return { kit, standard, actions: store?.actions }
}

/**
 * One rendered entry: standard kit + cached entry inject + common slot inject
 * + owner props (owner wins). The shares are erased at this render boundary;
 * the registration and renderSlot seams already proved their contracts.
 */
function ContextualEntry({
  slotKey, Comp, kit, standard, injected, slotInjected, ownerProps, hookContext, hasHookContext, children,
}: {
  slotKey: string
  Comp: FC<InjectedProps>
  kit: InjectedProps
  standard: InjectedProps
  injected: InjectedProps
  slotInjected: BoundSlotInject & { readonly slotHookFactories: SlotHookFactories }
  ownerProps: object
  hookContext: unknown
  hasHookContext: boolean
  children?: ReactNode
}) {
  const contextual = useMemo(
    () => {
      if (!hasHookContext) {
        throw new SlotAssemblyError(`slot '${slotKey}' has contextual injected Hooks but no hookContext`)
      }
      return bindSlotHookFactories(slotInjected.slotHookFactories, standard, hookContext)
    },
    [hasHookContext, hookContext, slotInjected.slotHookFactories, slotKey, standard],
  )
  return <Comp {...kit} {...injected} {...slotInjected.props} {...contextual} {...ownerProps}>{children}</Comp>
}

function renderEntry(
  slotKey: string,
  Comp: FC<InjectedProps>,
  kit: InjectedProps,
  standard: InjectedProps,
  injected: InjectedProps,
  slotInjected: BoundSlotInject,
  ownerProps: object,
  hookContext: unknown,
  hasHookContext: boolean,
  children: ReactNode | undefined,
): ReactNode {
  // `children` is a hoc layer's inner content; other kinds pass undefined.
  if (slotInjected.slotHookFactories === undefined) {
    return <Comp {...kit} {...injected} {...slotInjected.props} {...ownerProps}>{children}</Comp>
  }
  return (
    <ContextualEntry
      slotKey={slotKey}
      Comp={Comp}
      kit={kit}
      standard={standard}
      injected={injected}
      slotInjected={slotInjected as BoundSlotInject & { readonly slotHookFactories: SlotHookFactories }}
      ownerProps={ownerProps}
      hookContext={hookContext}
      hasHookContext={hasHookContext}
    >
      {children}
    </ContextualEntry>
  )
}

/** Props shared by the scope-specific Entry Components; `children` is a hoc layer's inner content. */
interface EntryProps {
  entry: StoredEntry
  ownerProps: object
  slotKey: string
  slotInjected: BoundSlotInject
  hookContext: unknown
  hasHookContext: boolean
  children?: ReactNode
}

function SessionEntry({ entry, ownerProps, binding, slotKey, slotInjected, hookContext, hasHookContext, children }: EntryProps & {
  binding: StandardSourceBinding & { readonly key: string }
}) {
  const host = useHost()
  const rootBinding = useRootBinding()
  const Comp = entry.component as FC<InjectedProps>
  const { kit, standard, actions } = standardKit(host, entry, 'session', rootBinding, binding)
  const injected = cachedSessionInject(entry, binding, actions)
  return renderEntry(slotKey, Comp, kit, standard, injected, slotInjected, ownerProps, hookContext, hasHookContext, children)
}

function SessionMaybeEntryBody({
  entry, ownerProps, binding, slotKey, slotInjected, hookContext, hasHookContext, children,
}: EntryProps & { binding: StandardSourceBinding }) {
  const host = useHost()
  const rootBinding = useRootBinding()
  const Comp = entry.component as FC<InjectedProps>
  const { kit, standard, actions } = standardKit(host, entry, 'session-maybe', rootBinding, binding)
  const injected = cachedSessionMaybeInject(entry, binding, actions)
  return renderEntry(slotKey, Comp, kit, standard, injected, slotInjected, ownerProps, hookContext, hasHookContext, children)
}

/**
 * Preserve the blank shell when it adopts its first Session. Remount on a switch or return to blank to
 * prevent state leaks. State that must survive belongs in Session-bound stores or hooks.
 * @see [Component inputs](../../../../../docs/subsystems/slots.md#component-inputs)
 */
function SessionMaybeEntry({ entry, ownerProps, slotKey, slotInjected, hookContext, hasHookContext, children }: EntryProps) {
  const binding = useScopeBinding()
  const epoch = useMaybeIncarnation(binding)
  return (
    <SessionMaybeEntryBody
      key={epoch}
      entry={entry}
      ownerProps={ownerProps}
      binding={binding}
      slotKey={slotKey}
      slotInjected={slotInjected}
      hookContext={hookContext}
      hasHookContext={hasHookContext}
    >
      {children}
    </SessionMaybeEntryBody>
  )
}

/** Adoption bookkeeping of one session-maybe outlet (see SessionMaybeEntry). */
interface MaybeIncarnation {
  /** Session generation this incarnation adopted; undefined while born blank and unadopted. */
  readonly adopted: object | undefined
  /** Incarnation counter — the child key; bumps exactly when an incarnation dies. */
  readonly epoch: number
}

const FIRST_INCARNATION: MaybeIncarnation = { adopted: undefined, epoch: 0 }

function useMaybeIncarnation(binding: StandardSourceBinding): number {
  const identity = binding.key === undefined
    ? undefined
    : (binding as ScopedStandardSourceBinding).ctx
  // The child key is an incarnation counter, NOT the session id: adoption
  // must keep the key constant across undefined → first id. Bookkeeping
  // lives in this stable (unkeyed) wrapper via the render-phase setState
  // form (React's sanctioned derived-state pattern: setState during render
  // of the same component re-renders once before children mount, and the
  // guard conditions make it convergent — StrictMode-safe).
  const [state, setState] = useState<MaybeIncarnation>(FIRST_INCARNATION)
  let { adopted, epoch } = state
  if (identity !== undefined && adopted === undefined) {
    // Adoption: same epoch — no remount.
    adopted = identity
    setState({ adopted, epoch })
  } else if (adopted !== undefined && identity !== undefined && identity !== adopted) {
    // Post-adoption session switch: next incarnation, born already adopted.
    adopted = identity
    epoch += 1
    setState({ adopted, epoch })
  } else if (adopted !== undefined && identity === undefined) {
    // Back to no-session: next incarnation, born blank (adopts anew later).
    adopted = undefined
    epoch += 1
    setState({ adopted, epoch })
  }
  return epoch
}

function RootEntry({ entry, ownerProps, slotKey, slotInjected, hookContext, hasHookContext, children }: EntryProps) {
  const host = useHost()
  const rootBinding = useRootBinding()
  const Comp = entry.component as FC<InjectedProps>
  const { kit, standard, actions } = standardKit(host, entry, 'root', rootBinding, undefined)
  const injected = cachedRootInject(entry, actions)
  return renderEntry(slotKey, Comp, kit, standard, injected, slotInjected, ownerProps, hookContext, hasHookContext, children)
}

interface FactoryOccurrenceValue {
  readonly host: SlotRendererHost
  readonly definition: StoredFactory
  readonly selected: Readonly<Record<string, FC<InjectedProps>>>
  readonly registrationKit: InjectedProps
  readonly store: HostObservable<unknown> | undefined
  readonly rootBinding: StandardSourceBinding
  readonly caller: FactoryRenderOwner
}

const FactoryOccurrenceContext = createContext<FactoryOccurrenceValue | null>(null)
const FactoryAncestryContext = createContext<ReadonlySet<string>>(new Set())
const EMPTY_FACTORY_SELECTION: Readonly<Record<string, FC<InjectedProps>>> = {}

function useFactorySlotRuntime(name: string, fallback: FC<InjectedProps>): FC<InjectedProps> {
  const occurrence = useContext(FactoryOccurrenceContext)
  if (occurrence === null) throw new SlotAssemblyError('useFactorySlot() called outside a Factory occurrence')
  if (!occurrence.host.isFactoryLive(occurrence.definition)) {
    throw new StaleAuthorizationError(`useFactorySlot('${name}') from a disposed Factory`)
  }
  const declared = occurrence.definition.slots?.[name]
  if (declared === undefined) {
    throw new SlotOwnershipError(`local slot '${name}' is not declared by factory '${occurrence.definition.name}'`)
  }
  const selected = occurrence.selected[name]
  const Selected = selected ?? fallback
  const usesFallback = selected === undefined
  const { definition, host } = occurrence
  const Anchor = declared.inline ? 'span' : 'div'
  return useMemo(function bindFactoryLocalComponent() {
    const localSlotKey = `${definition.name}:${name}`
    return function BoundFactoryLocalComponent(localProps: InjectedProps): ReactNode {
      const current = useContext(FactoryOccurrenceContext)
      const localScopeBinding = useScopeBinding()
      const localMaybeEpoch = useMaybeIncarnation(localScopeBinding)
      if (!host.isFactoryLive(definition)) {
        throw new StaleAuthorizationError(`local slot '${name}' from a disposed Factory`)
      }
      if (current === null || current.definition !== definition) {
        throw new SlotOwnershipError(`local slot '${name}' rendered outside factory '${definition.name}'`)
      }
      if (declared.scope === 'session' && localScopeBinding.key === undefined) {
        throw new SlotAssemblyError(
          `strict session local slot '${name}' from factory '${definition.name}' rendered without a scope binding`)
      }
      const localOwner = usesFallback ? definition : current.caller
      const localScopeIdentity = declared.scope === 'root'
        ? 'root'
        : declared.scope === 'session'
          ? `session:${sessionGenerationKeyOf(localScopeBinding as ScopedStandardSourceBinding)}`
          : `session-maybe:${localMaybeEpoch}`
      const localStandard = standardProps(declared.scope, current.rootBinding, localScopeBinding)
      const localRegistrationKit: InjectedProps = {
        ...current.registrationKit,
        // The Factory authorizes its child slots; whoever supplied this local wrote what it passes to them.
        ...factoryChildKit(host, definition, localOwner),
        renderFactorySlot: boundRenderFactorySlot(localOwner),
      }
      // The local may be supplied at a different scope from the Factory definition.
      // Derive its sources here, keeping the occurrence Store and the local Session.
      if (isSolidEntry({ component: Selected })) {
        localRegistrationKit['__solidSources'] = { hooks: {
          ...current.rootBinding.hooks,
          ...(declared.scope === 'root' ? {} : localScopeBinding.hooks),
          ...(current.store ? { store: current.store } : {}),
        } }
      }
      assertNoPropOverlap(`factory '${definition.name}' local slot '${name}'`, localRegistrationKit, localStandard)
      const provided = { ...localRegistrationKit, ...localStandard }
      assertNoPropOverlap(`factory '${definition.name}' local slot '${name}'`, provided, localProps)
      const onEntryError = useCallback((error: unknown): void => {
        host.reportFactoryError(definition.name, localOwner, error)
      }, [definition.name, host, localOwner])
      const content = (
        <FactoryErrorBoundary
          key={`${localSlotKey}:${localScopeIdentity}`}
          name={localSlotKey}
          anchor={Anchor}
          onEntryError={onEntryError}
        >
          <Selected {...provided} {...localProps} />
        </FactoryErrorBoundary>
      )
      if (usesFallback) return content
      return <Anchor data-plugin={localOwner.module ?? ''} data-slot-factory-children={localSlotKey} style={ANCHOR_STYLE}>{content}</Anchor>
    }
  }, [Anchor, Selected, declared.scope, definition, host, name, usesFallback])
}

function assertNoPropOverlap(owner: string, provided: InjectedProps, received: object): void {
  for (const name of Object.keys(received)) {
    if (Object.hasOwn(provided, name)) {
      throw new SlotAssemblyError(`${owner} received duplicate prop '${name}'`)
    }
  }
}

function factoryKit(
  host: SlotRendererHost,
  definition: StoredFactory,
  rootBinding: StandardSourceBinding,
  scopeBinding: StandardSourceBinding | undefined,
  occurrence: object,
): {
  kit: InjectedProps
  registrationKit: InjectedProps
  actions: object | undefined
  store: HostObservable<unknown> | undefined
} {
  const standard = standardProps(definition.scope, rootBinding, scopeBinding)
  const registrationKit: InjectedProps = { renderFactorySlot: boundRenderFactorySlot(definition) }
  if (definition.locale !== undefined) {
    const face = host.locale
    if (face === undefined) {
      throw new SlotAssemblyError(
        `factory declares locale namespace '${definition.locale}' but no locale face is installed`)
    }
    registrationKit['t'] = localeSeat(face, definition.locale)
  }
  const scoped = scopeBinding?.key === undefined ? undefined : scopeBinding as ScopedStandardSourceBinding
  const store = host.factoryStoreOf(definition, scoped, occurrence)
  if (store !== undefined) {
    registrationKit['useStore'] = observableHook(store)
    registrationKit['actions'] = store.actions
  }
  const childKit = factoryChildKit(host, definition, definition)
  if (childKit !== undefined) {
    registrationKit['renderSlot'] = childKit.renderSlot
    if (childKit.renderSlotChain !== undefined) registrationKit['renderSlotChain'] = childKit.renderSlotChain
  }
  if (definition.children !== undefined) {
    if (Object.values(definition.children).some(spec => spec.scope !== 'root')) {
      const sessionAdapter = host.scope('session')
      if (sessionAdapter === undefined) {
        throw new SlotAssemblyError("factory declares a session child without an installed 'session' scope adapter")
      }
      registrationKit['SessionProvider'] = scopeAreaProvider(sessionAdapter)
    }
  }
  const kit = { ...standard, ...registrationKit }
  if (isSolidEntry(definition)) {
    kit['__solidSources'] = { hooks: {
      ...rootBinding.hooks, ...scopeBinding?.hooks, ...(store ? { store } : {}),
    } }
  }
  return { kit, registrationKit, actions: store?.actions, store }
}

interface FactoryOccurrenceProps {
  definition: StoredFactory
  inputProps: object
  selected: Readonly<Record<string, FC<InjectedProps>>>
  caller: FactoryRenderOwner
}

/** Select local renderers under their original ancestry, after the Solid projection commits. */
function ProjectedLocal({ name, fallback, owner }: {
  name: string
  fallback: FC<InjectedProps>
  owner: InjectedProps
}) {
  const Local = useFactorySlotRuntime(name, fallback)
  return <Local {...owner} />
}

interface SolidFactoryInputs extends Omit<FactoryOccurrenceProps, 'definition'> {
  readonly scopeBinding?: StandardSourceBinding | undefined
}

/** Keep one occurrence identity per Solid owner. Locale changes only rebuild the
 * translation seat, while re-binding the Session also refreshes scoped injections. */
function solidFactoryController(host: SlotRendererHost, definition: StoredFactory) {
  return (input: Accessor<SolidFactoryInputs>, occurrence: object) => {
    const root = bindSolidSelector(() => host.root)(binding => binding)
    const revision = bindSolidSelector(() => definition.locale ? host.locale ?? noLocale : noLocale)(value => value.revision)
    const scope = createMemo(() => input().scopeBinding)
    const assembly = createMemo(() => {
      revision()
      return factoryKit(host, definition, root(), scope(), occurrence)
    })
    const actions = createMemo(() => assembly().actions)
    const injected = createMemo(() => runInject(definition, scope(), actions()))
    const context = createMemo<FactoryOccurrenceValue>(() => ({
      host, definition, selected: input().selected, caller: input().caller,
      rootBinding: root(), store: assembly().store, registrationKit: { ...assembly().registrationKit, ...injected() },
    }))
    const resolveLocal = (name: string, fallback: FC<InjectedProps>) => (owner: InjectedProps) => (
      <FactoryOccurrenceContext.Provider value={context()}>
        <ProjectedLocal name={name} fallback={fallback} owner={owner} />
      </FactoryOccurrenceContext.Provider>
    )
    createEffect(() => occurrence, current => host.retainFactoryOccurrence(definition, current))
    return createMemo(() => {
      const { kit } = assembly()
      const extra = injected()
      assertNoPropOverlap(`factory '${definition.name}' inject`, kit, extra)
      const provided = { ...kit, ...extra, useFactorySlot: resolveLocal }
      const owner = input().inputProps
      assertNoPropOverlap(`factory '${definition.name}' occurrence`, provided, owner)
      return { ...provided, ...owner }
    })
  }
}

function FactoryOccurrence({ definition, inputProps, selected, caller, binding, maybeEpoch }: FactoryOccurrenceProps & {
  binding: StandardSourceBinding
  maybeEpoch: number
}) {
  const host = useHost()
  // Solid owns the store and bindings. Only a projected local needs a mixed provider.
  if (isSolidEntry(definition)) {
    if (definition.scope === 'session' && binding.key === undefined) {
      throw new SlotAssemblyError(`strict session factory '${definition.name}' rendered without a scope binding`)
    }
    const Comp = definition.component as FC<InjectedProps>
    return <Comp inputProps={inputProps} selected={selected} caller={caller} scopeBinding={definition.scope === 'root' ? undefined : binding}
      __solidFactory={solidFactoryController(host, definition)} />
  }
  if (definition.scope === 'root') {
    return <FactoryOccurrenceBody definition={definition} inputProps={inputProps} selected={selected} caller={caller} />
  }
  if (definition.scope === 'session') {
    if (binding.key === undefined) {
      throw new SlotAssemblyError(`strict session factory '${definition.name}' rendered without a scope binding`)
    }
    return (
      <FactoryOccurrenceBody
        key={sessionGenerationKeyOf(binding as ScopedStandardSourceBinding)}
        definition={definition}
        inputProps={inputProps}
        selected={selected}
        caller={caller}
        scopeBinding={binding}
      />
    )
  }
  return (
    <FactoryOccurrenceBody
      key={maybeEpoch}
      definition={definition}
      inputProps={inputProps}
      selected={selected}
      caller={caller}
      scopeBinding={binding}
    />
  )
}

function FactoryOccurrenceBody({
  definition, inputProps, selected, caller, scopeBinding,
}: FactoryOccurrenceProps & { scopeBinding?: StandardSourceBinding | undefined }) {
  const host = useHost()
  const rootBinding = useRootBinding()
  const occurrence = useRef<object>({}).current
  const localeRevision = useLocaleRevision(host.locale)
  useEffect(
    () => host.retainFactoryOccurrence(definition, occurrence),
    [definition, host, occurrence],
  )
  const { kit, registrationKit, actions, store } = useMemo(
    () => factoryKit(host, definition, rootBinding, scopeBinding, occurrence),
    [definition, host, localeRevision, occurrence, rootBinding, scopeBinding],
  )
  const injected = useMemo(
    () => runInject(definition, scopeBinding, actions),
    [actions, definition, scopeBinding],
  )
  assertNoPropOverlap(`factory '${definition.name}' inject`, kit, injected)
  const provided = { ...kit, ...injected, useFactorySlot: useFactorySlotRuntime }
  assertNoPropOverlap(`factory '${definition.name}' occurrence`, provided, inputProps)
  const context = useMemo<FactoryOccurrenceValue>(() => ({
    host,
    definition,
    selected,
    store, registrationKit: { ...registrationKit, ...injected },
    rootBinding,
    caller,
  }), [caller, definition, host, injected, registrationKit, rootBinding, selected, store])
  const Comp = definition.component as FC<InjectedProps>
  return (
    <FactoryOccurrenceContext.Provider value={context}>
      <Comp {...provided} {...inputProps} />
    </FactoryOccurrenceContext.Provider>
  )
}

function FactoryOutlet({ name, inputProps, slots: selected = EMPTY_FACTORY_SELECTION, fallback, caller }: {
  name: string
  inputProps: object
  slots?: Readonly<Record<string, FC<InjectedProps>>> | undefined
  fallback?: ReactNode
  caller: FactoryRenderOwner
}) {
  const host = useHost()
  const ancestors = useContext(FactoryAncestryContext)
  const binding = useScopeBinding()
  const maybeEpoch = useMaybeIncarnation(binding)
  const version = observableHook(registryVersion(host, name, 'factory'))(value => value)
  const definition = host.factoryOf(name)
  const nextAncestors = useMemo(() => new Set(ancestors).add(name), [ancestors, name])
  if (definition === undefined) return <>{fallback ?? null}</>
  if (ancestors.has(name)) throw new SlotOwnershipError(`recursive render of factory '${name}'`)
  for (const localName of Object.keys(selected)) {
    if (definition.slots?.[localName] === undefined) {
      throw new SlotOwnershipError(`local slot '${localName}' is not declared by factory '${name}'`)
    }
  }
  const scopeIdentity = definition.scope === 'root'
    ? 'root'
    : definition.scope === 'session'
      ? binding.key === undefined
        ? 'session:absent'
        : `session:${sessionGenerationKeyOf(binding as ScopedStandardSourceBinding)}`
      : `session-maybe:${maybeEpoch}`
  const Anchor = definition.inline ? 'span' : 'div'
  return (
    <Anchor data-plugin={definition.module ?? ''} data-slot-factory={name} style={ANCHOR_STYLE}>
      <FactoryOutletBody key={`${name}:${version}:${scopeIdentity}`} name={name} definition={definition}
        inputProps={inputProps} selected={selected} caller={caller} binding={binding} maybeEpoch={maybeEpoch}
        nextAncestors={nextAncestors} anchor={Anchor} />
    </Anchor>
  )
}

/** The resolved factory occurrence inside its crash boundary; its own component keeps the error callback stable. */
function FactoryOutletBody({ name, definition, inputProps, selected, caller, binding, maybeEpoch, nextAncestors, anchor }: {
  readonly name: string
  readonly definition: StoredFactory
  readonly inputProps: object
  readonly selected: Readonly<Record<string, FC<InjectedProps>>>
  readonly caller: FactoryRenderOwner
  readonly binding: StandardSourceBinding
  readonly maybeEpoch: number
  readonly nextAncestors: ReadonlySet<string>
  readonly anchor: SlotAnchorTag
}) {
  const host = useHost()
  const onEntryError = useCallback((error: unknown): void => {
    host.reportFactoryError(name, definition, error)
  }, [definition, host, name])
  return (
    <FactoryErrorBoundary name={name} anchor={anchor} onEntryError={onEntryError}>
      <FactoryAncestryContext.Provider value={nextAncestors}>
        <FactoryOccurrence
          definition={definition}
          inputProps={inputProps}
          selected={selected}
          caller={caller}
          binding={binding}
          maybeEpoch={maybeEpoch}
        />
      </FactoryAncestryContext.Provider>
    </FactoryErrorBoundary>
  )
}

function StrictSessionEntry({
  slotKey, anchor, crashed, entry, ownerProps, slotInjected, hookContext, hasHookContext, onEntryError, children,
}: EntryProps & {
  anchor: SlotAnchorTag
  crashed?: ReactNode
  onEntryError: (error: unknown) => void
}) {
  const binding = useScopeBinding()
  if (binding.key === undefined) {
    throw new SlotAssemblyError(`strict session slot '${slotKey}' rendered without a scope binding`)
  }
  const scopedBinding = binding as ScopedStandardSourceBinding
  // Per-session remount rides this key; per-entry remount rides the outer
  // element's entry-identity key (the outlet's guarded() call).
  return (
    <SlotErrorBoundary
      slotKey={slotKey}
      anchor={anchor}
      crashed={crashed}
      key={sessionGenerationKeyOf(scopedBinding)}
      onEntryError={onEntryError}
    >
      <SessionEntry
        entry={entry}
        ownerProps={ownerProps}
        binding={scopedBinding}
        slotKey={slotKey}
        slotInjected={slotInjected}
        hookContext={hookContext}
        hasHookContext={hasHookContext}
      >
        {children}
      </SessionEntry>
    </SlotErrorBoundary>
  )
}

/** Props of one hoc layer Component: the owner share and the content it wraps. */
interface HocLayerProps {
  owner: object
  children: ReactNode
}

/** Render the content inside one hoc layer: the next inner layer, or the owner's content itself at the innermost layer. */
type RenderHocInner = (owner: object, children: ReactNode) => ReactNode

/** The innermost step: the owner's content unchanged, with no Component of its own. */
const renderHocContent: RenderHocInner = (_owner, children) => children

/**
 * Report one hoc layer's failure to the registry host without retiring the layer's registration.
 * @param host - registry host owning the ledger.
 * @param slotKey - the hoc slot.
 * @param entry - the layer's registration.
 * @returns the error callback for that layer's boundary.
 */
function useHocEntryError(
  host: SlotRendererHost,
  slotKey: string,
  entry: StoredEntry,
): (error: unknown) => void {
  return useCallback((error: unknown): void => {
    host.reportEntryError(slotKey, entry, error, { abdicate: false })
  }, [entry, host, slotKey])
}

/**
 * Build one hoc layer Component. Scope, entry, and crash reporting are fixed
 * here; a render passes only the owner share and the next inner layer. A
 * crashed layer renders that inner content for the rest of that occurrence's
 * mount and stays registered, so other occurrences keep it.
 * @param host - registry host owning the ledger.
 * @param slotKey - the hoc slot.
 * @param spec - its live declaration.
 * @param entry - the layer's registration.
 * @param renderInner - renders the content inside this layer.
 * @returns the layer Component.
 */
function hocLayer(
  host: SlotRendererHost,
  slotKey: string,
  spec: SlotSpec<SlotEntryDef>,
  entry: StoredEntry,
  renderInner: RenderHocInner,
): FC<HocLayerProps> {
  const Anchor: SlotAnchorTag = spec.inline === true ? 'span' : 'div'
  const slotInjected = cachedSlotInject(spec.inject)
  const forwardChildren: RenderHocInner = (owner, children) => (
    <HocContentBoundary>{renderInner(owner, children)}</HocContentBoundary>
  )
  // A layer's failure belongs to the occurrence it rendered; retiring it would strip every other occurrence too.
  let Layer: FC<HocLayerProps>
  switch (spec.scope) {
    case 'session':
      Layer = ({ owner, children }) => {
        const inner = forwardChildren(owner, children)
        const onEntryError = useHocEntryError(host, slotKey, entry)
        return (
          <StrictSessionEntry
            slotKey={slotKey} anchor={Anchor} crashed={inner} onEntryError={onEntryError}
            entry={entry} ownerProps={owner} slotInjected={slotInjected} hookContext={undefined} hasHookContext={false}
          >
            {inner}
          </StrictSessionEntry>
        )
      }
      break
    case 'session-maybe':
      Layer = ({ owner, children }) => {
        const inner = forwardChildren(owner, children)
        const onEntryError = useHocEntryError(host, slotKey, entry)
        return (
          <SlotErrorBoundary slotKey={slotKey} anchor={Anchor} crashed={inner} onEntryError={onEntryError}>
            <SessionMaybeEntry
              entry={entry} ownerProps={owner} slotKey={slotKey} slotInjected={slotInjected} hookContext={undefined} hasHookContext={false}
            >
              {inner}
            </SessionMaybeEntry>
          </SlotErrorBoundary>
        )
      }
      break
    case 'root':
      Layer = ({ owner, children }) => {
        const inner = forwardChildren(owner, children)
        const onEntryError = useHocEntryError(host, slotKey, entry)
        return (
          <SlotErrorBoundary slotKey={slotKey} anchor={Anchor} crashed={inner} onEntryError={onEntryError}>
            <RootEntry
              entry={entry} ownerProps={owner} slotKey={slotKey} slotInjected={slotInjected} hookContext={undefined} hasHookContext={false}
            >
              {inner}
            </RootEntry>
          </SlotErrorBoundary>
        )
      }
      break
  }
  return Layer
}

/**
 * The layers one dispatch applies: wildcard layers plus layers registered for
 * `entryKey`, an exact-key layer replacing the wildcard layer with its id.
 * Winners arrive in ledger order (priority first), so the stable sort by
 * `order` keeps priority, then registration order, within equal orders.
 * @param winners - the slot's shadowing winners.
 * @param entryKey - the dispatch key, or undefined for wildcard-only dispatch.
 * @returns the layers, lowest `order` (outermost) first.
 */
function hocLayersFor(winners: readonly StoredEntry[], entryKey: string | undefined): readonly StoredEntry[] {
  const exactIds = new Set<string | undefined>()
  if (entryKey !== undefined) {
    for (const entry of winners) if (entry.options.key === entryKey) exactIds.add(entry.options.id)
  }
  return winners
    .filter(entry => entry.options.key === undefined ? !exactIds.has(entry.options.id) : entry.options.key === entryKey)
    .sort((a, b) => (a.options.order ?? 0) - (b.options.order ?? 0))
}

/**
 * Nest the given layers into one render function, first layer outermost.
 * Each layer adds exactly one Component; with no layer the result renders the
 * owner's content directly.
 * @param host - registry host owning the ledger.
 * @param slotKey - the hoc slot.
 * @param spec - its live declaration.
 * @param layers - the dispatch's layers, outermost first.
 * @returns the composed render function; its layer Components are the layer set's identity.
 */
function composeHocLayers(
  host: SlotRendererHost,
  slotKey: string,
  spec: SlotSpec<SlotEntryDef>,
  layers: readonly StoredEntry[],
): RenderHocInner {
  const Anchor = spec.inline ? 'span' : 'div'
  return layers.reduceRight<RenderHocInner>((renderInner, entry, index) => {
    const Layer = hocLayer(host, slotKey, spec, entry, renderInner)
    return (owner, children) => {
      const body = <Layer owner={owner}>{children}</Layer>
      return index === 0 ? body : <Anchor data-plugin={entry.module ?? ''} data-slot-children={slotKey} style={ANCHOR_STYLE}>{body}</Anchor>
    }
  }, renderHocContent)
}

/** One compiled layer chain for one dispatch key of one hoc declaration. */
interface CompiledHoc {
  /** Ledger version this chain was last validated against. */
  version: number
  /** The ordered layers the chain was composed from, compared by identity. */
  readonly layers: readonly StoredEntry[]
  /** The composed render function. */
  readonly render: RenderHocInner
}

/** Dispatch chains by slot name; distinct slots can share the same spec object but have independent ledger versions. */
type HocChainsBySlot = Map<string, Map<string | undefined, CompiledHoc>>

/** Outlets of one named slot and dispatch key share layer Component identities without retaining replaced specs. */
const hocChains = new WeakMap<SlotRendererHost, WeakMap<SlotSpec<SlotEntryDef>, HocChainsBySlot>>()

/**
 * Whether two layer lists hold the same entries in the same order.
 * @param a - one list.
 * @param b - the other list.
 * @returns whether they are element-wise identical.
 */
function sameLayers(a: readonly StoredEntry[], b: readonly StoredEntry[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry === b[index])
}

/**
 * The shared layer chain for one dispatch key: revalidated once per ledger
 * version and recomposed only when this key's ordered layers change, so a
 * registration for another key never remounts this key's content.
 * @param host - registry host owning the ledger.
 * @param slotKey - the hoc slot.
 * @param spec - its live declaration.
 * @param entryKey - the dispatch key, or undefined for wildcard-only dispatch.
 * @returns the ordered layers and their shared render function.
 */
function hocChainFor(
  host: SlotRendererHost,
  slotKey: string,
  spec: SlotSpec<SlotEntryDef>,
  entryKey: string | undefined,
): CompiledHoc {
  let bySpec = hocChains.get(host)
  if (bySpec === undefined) {
    bySpec = new WeakMap()
    hocChains.set(host, bySpec)
  }
  let bySlot = bySpec.get(spec)
  if (bySlot === undefined) {
    bySlot = new Map()
    bySpec.set(spec, bySlot)
  }
  let chains = bySlot.get(slotKey)
  if (chains === undefined) {
    chains = new Map()
    bySlot.set(slotKey, chains)
  }
  const version = host.getVersion(slotKey)
  const cached = chains.get(entryKey)
  if (cached !== undefined && cached.version === version) return cached
  const layers = hocLayersFor(host.entriesOfSlot(slotKey), entryKey)
  if (cached !== undefined && sameLayers(cached.layers, layers)) {
    cached.version = version
    return cached
  }
  const chain = { version, layers, render: layers.length === 0 ? renderHocContent : composeHocLayers(host, slotKey, spec, layers) }
  chains.set(entryKey, chain)
  return chain
}

/** Hoc dispatch over the shared per-key chain; the enclosing outlet re-renders on every ledger version. */
function HocOutlet({ ownerProps, renderLayers, children }: {
  ownerProps: object
  renderLayers: RenderHocInner
  children: ReactNode
}) {
  if (renderLayers === renderHocContent) return children
  return <HocOutletBoundary>{renderLayers(ownerProps, children)}</HocOutletBoundary>
}

/**
 * Anchor style shared by every outlet wrapper: `display:contents` keeps the
 * wrapper out of layout (grid/flex parents see the slot's own children), so
 * the anchor is purely addressable surface. Module-level constant — a stable
 * reference so the wrapper never diffs its style prop.
 */
const ANCHOR_STYLE = { display: 'contents' } as const

/** The surrounding tree owns only the anchor. Solid reconciles its complete contents. */
class SolidOutlet extends Component<
  { host: SlotRendererHost; slotKey: string; input: SolidOutletInput },
  { targets: Map<StoredEntry, HTMLElement> }
> {
  override state = { targets: new Map<StoredEntry, HTMLElement>() }
  private closing = false
  private readonly attach = (entry: StoredEntry, node: HTMLElement) => {
    this.setState(({ targets }) => ({ targets: new Map(targets).set(entry, node) }))
    return () => {
      if (this.closing) return
      this.setState(({ targets }) => {
        if (targets.get(entry) !== node) return null
        const next = new Map(targets)
        next.delete(entry)
        return { targets: next }
      })
    }
  }

  private readonly anchor = createRef<HTMLDivElement>()
  private outlet?: ReturnType<typeof mountSolidSlot>

  override componentDidMount(): void {
    const { host, slotKey, input } = this.props
    if (!this.anchor.current) throw new SlotAssemblyError('Solid outlet mounted without an anchor')
    this.closing = false
    this.outlet = mountSolidSlot(this.anchor.current, host, slotKey, { ...input, attach: this.attach },
      (entry, actions, binding) => {
        if (!binding) return cachedRootInject(entry, actions)
        return input.optional
          ? cachedSessionMaybeInject(entry, binding, actions)
          : cachedSessionInject(entry, binding, actions)
      })
  }

  override componentDidUpdate(previous: Readonly<SolidOutlet['props']>): void {
    if (previous.input !== this.props.input) this.outlet?.update(this.props.input)
  }
  override componentWillUnmount(): void {
    this.closing = true
    this.outlet?.dispose()
  }

  override render() {
    const { slotKey, input } = this.props
    return <>
      <div data-slot={slotKey} style={ANCHOR_STYLE} ref={this.anchor} />
      {Array.from(this.state.targets, ([entry, target]) => createPortal(
        <LegacyListRow entry={entry} slotKey={slotKey} input={input} />, target, String(entryKeyOf(entry)),
      ))}
    </>
  }
}

/** Keep legacy plug-ins in the existing provider tree while Solid owns list ordering and DOM. */
function LegacyListRow({ entry, slotKey, input }: {
  entry: StoredEntry
  slotKey: string
  input: SolidOutletInput
}) {
  const host = useHost()
  useLocaleRevision(host.locale)
  // The roster can lose a provider before Solid commits removal of its portal.
  // Observe that same roster and retire the row before a consumer reads missing hooks.
  useRootBinding()
  if (!host.entriesOfSlot(slotKey).includes(entry)) return null
  return <GuardedEntry slotKey={slotKey} anchor="div" entry={entry} owner={input.owner}
    slotInjected={cachedSlotInject(input.injected)} hasHookContext={false} hookContext={undefined}
    abdicate scope="root" />
}

function OptionalSolidOutlet({ host, slotKey, input, binding }: {
  host: SlotRendererHost
  slotKey: string
  input: SolidOutletInput
  binding: StandardSourceBinding
}) {
  const epoch = useMaybeIncarnation(binding)
  return <SolidOutlet key={epoch} host={host} slotKey={slotKey} input={{ ...input, binding, optional: true }} />
}

function SlotOutlet({ slotKey, ownerProps, opts, declaredInline, moduleName }: {
  slotKey: string
  ownerProps: object
  opts?: OutletOpts | undefined
  declaredInline: boolean
  moduleName: string
}) {
  const host = useHost()
  // A native tree observes the ledger and locale directly. Only a change of rendering
  // mode needs to reach the parent. Mixed lists keep their original Solid row owners.
  const native = observableHook(registryVersion(host, slotKey))((version) => {
    const spec = host.specOf(slotKey)
    return spec !== undefined && spec.kind !== 'hoc' && !spec.inline &&
      !opts?.overlay && !opts?.fallbackOnly && opts?.fallback == null &&
      !(spec.inject && 'hooks' in spec.inject) &&
      ((spec.scope === 'root' && spec.kind === 'list') || hasSolidViews(host, slotKey)) ? 'solid' : version
  }) === 'solid'
  useLocaleRevision(native ? undefined : host.locale)
  const scopeBinding = useScopeBinding()
  const spec = host.specOf(slotKey)
  if (native && spec && spec.kind !== 'hoc') {
    if (spec.scope === 'session' && scopeBinding.key === undefined) {
      throw new SlotAssemblyError(`strict session slot '${slotKey}' rendered without a scope binding`)
    }
    const input = {
      kind: spec.kind, only: opts?.only, entryKey: opts?.entryKey, owner: ownerProps,
      moduleName, injected: spec.inject,
    }
    if (spec.scope === 'session-maybe') {
      return <OptionalSolidOutlet key={slotKey} host={host} slotKey={slotKey} input={input} binding={scopeBinding} />
    }
    const binding = spec.scope === 'root' ? undefined : scopeBinding as ScopedStandardSourceBinding
    const generation = binding ? sessionGenerationKeyOf(binding) : ''
    return <SolidOutlet key={`${slotKey}:${generation}`} host={host} slotKey={slotKey} input={{ ...input, binding }} />
  }
  // Keep the layout-neutral data-slot wrapper across fallback, failure and unload so dynamic styles
  // retain their target. Only a live declaration can dispatch entries.
  if (spec === undefined) {
    const Anchor = declaredInline ? 'span' : 'div'
    return <Anchor data-slot={slotKey} style={ANCHOR_STYLE} />
  }
  return renderOutletContent(host, slotKey, ownerProps, opts, scopeBinding, spec, moduleName)
}

/** Kind dispatch behind the outlet anchor (single/keyed/list/chain/hoc, fallbacks, crash faces). */
function renderOutletContent(
  host: SlotRendererHost,
  slotKey: string,
  ownerProps: object,
  opts: OutletOpts | undefined,
  scopeBinding: StandardSourceBinding,
  spec: SlotSpec<SlotEntryDef>,
  moduleName: string,
): ReactNode {
  const Anchor = spec.inline === true ? 'span' : 'div'
  const outlet = (content: ReactNode, rootModule?: string) => (
    <Anchor data-plugin={rootModule} data-slot={slotKey} style={ANCHOR_STYLE}>{content}</Anchor>
  )
  if (spec.kind === 'chain' && opts?.fallbackOnly === true) {
    return outlet(renderChainResult(slotKey, null, opts, Anchor, moduleName), moduleName)
  }
  if (spec.scope === 'session' && scopeBinding.key === undefined) {
    throw new SlotAssemblyError(`strict session slot '${slotKey}' rendered without a scope binding`)
  }
  if (spec.kind === 'hoc') {
    const { render, layers } = hocChainFor(host, slotKey, spec, opts?.entryKey)
    const outer = layers[0]
    const children = outer === undefined ? opts?.children
      : <Anchor data-plugin={moduleName} data-slot-children={slotKey} style={ANCHOR_STYLE}>{opts?.children}</Anchor>
    return outlet(
      <HocOutlet ownerProps={ownerProps} renderLayers={render}>{children}</HocOutlet>,
      outer === undefined ? moduleName : outer.module ?? '',
    )
  }
  const rows = selectSlotRows(host, slotKey, {
    kind: spec.kind, only: opts?.only, entryKey: opts?.entryKey, owner: ownerProps,
  })
  const slotInjected = cachedSlotInject(spec.inject)

  // The boundary must wrap the Entry ELEMENT, not live inside it: inject
  // factories and kit synthesis run in the Entry body and must land in the
  // per-entry fallback rather than escaping to the tree above.
  const guarded = (entry: StoredEntry, key?: string | number, owner: object = ownerProps) => (
    <GuardedEntry
      key={key}
      slotKey={slotKey}
      anchor={Anchor}
      entry={entry}
      owner={owner}
      slotInjected={slotInjected}
      hasHookContext={opts !== undefined && Object.hasOwn(opts, 'hookContext')}
      hookContext={opts?.hookContext}
      // Shadowing kinds abdicate on crash (the cell falls to its next
      // survivor); chain reports without abdicating — election alternatives
      // resolve at select time, and retiring a crashed elected entry would
      // change the static crash face.
      abdicate={spec.kind !== 'chain'}
      scope={spec.scope}
    />
  )
  if (spec.kind === 'chain') {
    const winner = rows[0]
    const entry = winner?.entry
    const elected = entry ? guarded(entry, entryKeyOf(entry), { ...ownerProps, matched: winner.matched }) : null
    return outlet(renderChainResult(slotKey, elected, opts, Anchor, moduleName), entry ? entry.module ?? '' : moduleName)
  }
  if (rows.length === 0) return outlet(opts?.fallback, moduleName)
  if (spec.kind !== 'list') {
    const entry = rows[0]?.entry
    if (!entry) return outlet(<Anchor data-plugin="" data-slot-error={slotKey} />)
    return outlet(guarded(entry, entryKeyOf(entry)), entry.module ?? '')
  }
  // Winner rows key by entry identity (see entryKeyOf); dry-cell rows key by
  // id — the disjoint prefixes keep the two namespaces from colliding.
  return outlet(
    <>
      {rows.map((item, i) => item.entry !== undefined
        ? (
          <Anchor data-plugin={item.entry.module ?? ''} data-slot-item="" style={ANCHOR_STYLE} key={`e${entryKeyOf(item.entry)}`}>
            {guarded(item.entry)}
          </Anchor>
        )
        : <Anchor data-plugin="" data-slot-error={slotKey} key={`x${item.id ?? i}`} />)}
    </>,
  )
}

/** One entry element inside the crash boundary its scope requires; its own component keeps the error callback stable. */
function GuardedEntry({ slotKey, anchor, entry, owner, slotInjected, hookContext, hasHookContext, abdicate, scope }: {
  readonly slotKey: string
  readonly anchor: SlotAnchorTag
  readonly entry: StoredEntry
  readonly owner: object
  readonly slotInjected: BoundSlotInject
  readonly hookContext: unknown
  readonly hasHookContext: boolean
  readonly abdicate: boolean
  readonly scope: SlotScope
}) {
  const host = useHost()
  const onEntryError = useCallback((error: unknown): void => {
    host.reportEntryError(slotKey, entry, error, { abdicate })
  }, [abdicate, entry, host, slotKey])
  if (scope === 'session') {
    return (
      <StrictSessionEntry
        slotKey={slotKey}
        anchor={anchor}
        entry={entry}
        ownerProps={owner}
        slotInjected={slotInjected}
        hookContext={hookContext}
        hasHookContext={hasHookContext}
        onEntryError={onEntryError}
      />
    )
  }
  return (
    <SlotErrorBoundary slotKey={slotKey} anchor={anchor} onEntryError={onEntryError}>
      {scope === 'session-maybe'
        ? (
          <SessionMaybeEntry
            entry={entry}
            ownerProps={owner}
            slotKey={slotKey}
            slotInjected={slotInjected}
            hookContext={hookContext}
            hasHookContext={hasHookContext}
          />
        )
        : (
          <RootEntry
            entry={entry}
            ownerProps={owner}
            slotKey={slotKey}
            slotInjected={slotInjected}
            hookContext={hookContext}
            hasHookContext={hasHookContext}
          />
        )}
    </SlotErrorBoundary>
  )
}

/** Render a chain election while preserving the overlay fallback's tree position. */
function renderChainResult(
  slotKey: string,
  elected: ReactNode,
  opts: (RenderOpts & ChainRenderOpts) | undefined,
  Anchor: SlotAnchorTag,
  moduleName: string,
): ReactNode {
  if (!opts?.overlay) return elected ?? <>{opts?.fallback ?? null}</>
  return (
    <>
      <Anchor
        data-plugin={moduleName}
        data-chain-overlay-fallback={slotKey}
        style={{ display: elected === null ? 'contents' : 'none' }}
      >
        {opts.fallback ?? null}
      </Anchor>
      {elected}
    </>
  )
}

/** Root outlet: the shell's single ctx-level render entry — an unregistered 'root' is a boot-order failure, never a silent blank. */
function RootOutlet({ ownerProps }: { ownerProps: object }) {
  const host = useHost()
  observableHook(registryVersion(host, 'root'))(value => value)
  useLocaleRevision(host.locale)
  const entry = host.entriesOfSlot('root')[0]
  if (!entry) {
    // Registrations exist but every one abdicated: the shadowing collapse ran
    // dry, so the crash face replaces the tree (registered-but-broken is a
    // crash, not the boot-order assembly failure below).
    if (host.entriesOf('root').length > 0) return <div data-plugin="" data-slot-error="root" />
    throw new SlotAssemblyError("renderSlot('root') before any 'root' registration (boot order)")
  }
  if (hasSolidViews(host, 'root')) {
    return <SolidOutlet host={host} slotKey="root" input={{
      kind: 'single', owner: ownerProps, moduleName: '', injected: undefined,
    }} />
  }
  // Same anchor contract as SlotOutlet: 'root' is a slot like any other, and
  // display:contents keeps the wrapper out of the shell's layout.
  return (
    <div data-plugin={entry.module ?? ''} data-slot="root" style={ANCHOR_STYLE}>
      <RootEntryOutlet key={entryKeyOf(entry)} entry={entry} ownerProps={ownerProps} />
    </div>
  )
}

/** The registered 'root' entry inside its crash boundary; its own component keeps the error callback stable. */
function RootEntryOutlet({ entry, ownerProps }: {
  readonly entry: StoredEntry
  readonly ownerProps: object
}) {
  const host = useHost()
  const onEntryError = useCallback((error: unknown): void => {
    host.reportEntryError('root', entry, error, { abdicate: true })
  }, [entry, host])
  return (
    <SlotErrorBoundary slotKey="root" onEntryError={onEntryError}>
      <RootEntry
        entry={entry}
        ownerProps={ownerProps}
        slotKey="root"
        slotInjected={EMPTY_SLOT_INJECT}
        hookContext={undefined}
        hasHookContext={false}
      />
    </SlotErrorBoundary>
  )
}

/**
 * Build the renderer installed into the `ui-renderer` SlotRegistry
 * (ctx.slots.install(createSlotRenderer()) at boot; the service owns the
 * install/renderSlot contract and the double-install/not-installed throws).
 * @returns the renderer.
 */
export function createSlotRenderer(): SlotRenderer {
  return {
    renderRoot(host, ownerProps) {
      return (
        <HostContext.Provider value={host}>
          <RootStandardProvider>
            <ScopeProvider scope="session-maybe">
              <RootOutlet ownerProps={ownerProps} />
            </ScopeProvider>
          </RootStandardProvider>
        </HostContext.Provider>
      )
    },
  }
}

/**
 * Start a Solid application directly in the boot container. Only projected children
 * use the provider tree on the detached compatibility root.
 * @param container - application host, initially empty or containing the boot screen.
 * @param host - installed Slot renderer services.
 * @param errors - shared synchronous error capture for child commits.
 * @returns a release handle if the current winner is a Solid view.
 */
export function mountSolidApplication(container: HTMLElement, host: SlotRendererHost | undefined, errors: RootErrorCapture) {
  const first = host?.entriesOfSlot('root')[0]
  if (!host || !first || !isSolidEntry(first)) return undefined
  const anchor = container.ownerDocument.createElement('div')
  anchor.dataset.slot = 'root'
  anchor.style.display = 'contents'
  const outlets = new Map<string, ReactNode>()
  let mixed: ReturnType<typeof createRoot> | undefined
  let mounting = true
  let closed = false
  const renderChildren = () => {
    if (closed || (!mixed && !outlets.size)) return
    mixed ??= createRoot(container.ownerDocument.createDocumentFragment(), errors.options)
    mixed.render(
      <HostContext.Provider value={host}>
        <RootStandardProvider>
          <ScopeProvider scope="session-maybe">{[...outlets.values()]}</ScopeProvider>
        </RootStandardProvider>
      </HostContext.Provider>,
    )
  }
  // Coalesce the six projections before paint. Scheduling a separate concurrent render
  // would let a retained drawer keep its wide contents after the grid returned to a rail.
  let queued = false
  const commit = () => {
    if (mounting || closed || queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (!closed) errors.run(() => { flushSync(renderChildren) })
    })
  }
  let mounted: ReturnType<typeof mountSolidSlot> | undefined
  const unmount = () => {
    closed = true
    try { mixed?.unmount() } finally {
      try { mounted?.dispose() } finally { anchor.remove() }
    }
  }
  container.appendChild(anchor)
  try {
    mounted = mountSolidSlot(anchor, host, 'root', {
      kind: 'single', owner: {}, moduleName: '', injected: undefined,
      application: {
        project: createProjection(outlets, commit),
        children: entry => ({
          renderFactorySlot: boundRenderFactorySlot(entry),
          ...(entry.children ? { renderSlot: boundRenderSlot(host, entry), renderSlotChain: boundRenderSlotChain(host, entry) } : {}),
        }),
      },
      attach(entry, node) {
        outlets.set('fallback', createPortal(<RootEntryOutlet entry={entry} ownerProps={{}} />, node))
        commit()
        return () => { outlets.delete('fallback'); commit() }
      },
    }, cachedRootInject)
    mounting = false
    errors.run(() => { flushSync(renderChildren) })
    for (const child of [...container.childNodes]) if (child !== anchor) child.remove()
    return { unmount }
  } catch (error) {
    unmount()
    throw error
  }
}
