/** @jsxImportSource @solidjs/web */
import { createEffect, createMemo, createSignal, Errored, flush, For, untrack, type Accessor } from 'solid-js'
import { render, type JSX } from '@solidjs/web'
import type { ScopedStandardSourceBinding, SlotRendererHost, StandardSourceBinding, StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SolidProjection } from './solid-leaf.ts'
import { SlotAssemblyError } from './errors.ts'
import { localeSeat, noLocale } from './locale.ts'
import { registryVersion } from './snapshot.ts'
import { selectSlotRows, type SlotRow, type SlotSelection } from './slot-selection.ts'
import { bindSolidSelector, standardSelectors } from './solid-selector.ts'

interface SolidView {
  readonly className: string | null | undefined
  readonly body: (props: Accessor<object>) => JSX.Element
}

type Composite = (props: Accessor<object>, project: SolidProjection) => JSX.Element
const composites = new WeakMap<object, Composite>()

/**
 * Remember registrations that consume raw sources and project nested children.
 * @param component - stable registration identity.
 * @param body - view before adapting it to a mixed parent.
 */
export function rememberComposite<P extends object>(
  component: object, body: (props: Accessor<P>, project: SolidProjection) => JSX.Element,
): void {
  composites.set(component, body as Composite)
}

const views = new WeakMap<object, SolidView>()

/**
 * Associate the original view with its callable registration for mixed outlets.
 * @param component - identity stored in SlotCore.
 * @param view - native Solid view and its optional layout root.
 */
export function rememberView<P extends object>(component: object, view: {
  className: SolidView['className']
  body: (props: Accessor<P>) => JSX.Element
}): void {
  views.set(component, view as SolidView)
}

/**
 * Identify entries that can use Solid source bindings in either renderer.
 * @param entry - registration being composed.
 * @returns whether this registration has a native Solid body.
 */
export function isSolidEntry(entry: { component: unknown }): boolean {
  return views.has(entry.component as object) || composites.has(entry.component as object)
}

/**
 * A native outlet must be able to render every successor, including shadowed entries.
 * @param host - live registry.
 * @param key - outlet name.
 * @returns whether the whole registration set can run in one Solid owner.
 */
export function hasSolidViews(host: SlotRendererHost, key: string): boolean {
  const entries = host.entriesOf(key)
  return entries.length > 0 && entries.every(entry =>
    entry.children === undefined && views.has(entry.component as object))
}

/** Committed inputs from the declaring owner. */
export interface SolidOutletInput extends SlotSelection {
  readonly moduleName: string
  readonly optional?: boolean
  readonly binding?: StandardSourceBinding | undefined
  readonly injected: object | undefined
  readonly application?: {
    project: SolidProjection
    children: (entry: StoredEntry) => object
  }
  readonly attach?: (entry: StoredEntry, target: HTMLElement) => () => void
}

/** Registration-level inject caching is shared with mixed outlets. */
type Inject = (entry: StoredEntry, actions: object | undefined, binding: StandardSourceBinding | undefined) => object

function SolidEntry(props: {
  host: SlotRendererHost
  entry: StoredEntry
  input: Accessor<SolidOutletInput>
  row: Accessor<SlotRow>
  inject: Inject
  revision: Accessor<number>
  root: Accessor<StandardSourceBinding>
}): JSX.Element {
  const { host, entry, input, row, inject, revision, root } = props
  const view = views.get(entry.component as object)
  const application = untrack(input).application
  const composite = application && composites.get(entry.component as object)
  if (!view && !composite) throw new SlotAssemblyError('Unrecognized Solid entry')
  const binding = createMemo(() => input().binding)
  const store = createMemo(() => {
    const current = binding()
    return host.storeOf(entry, current?.key === undefined ? undefined : current as ScopedStandardSourceBinding)
  })
  const injected = createMemo(() => inject(entry, store()?.actions, binding()))
  const selectStore = bindSolidSelector(() => {
    const source = store()
    if (!source) throw new SlotAssemblyError('Solid selector needs a declared store')
    return source
  })
  const rootSelectors = standardSelectors(root)
  const scopeSelectors = standardSelectors(binding)
  const values = createMemo(() => {
    const owner = input()
    const kit: Record<string, unknown> = {
      ...root().props, ...rootSelectors(), ...binding()?.props, ...scopeSelectors(),
    }
    const instance = store()
    if (instance) Object.assign(kit, { selectStore, actions: instance.actions })
    if (entry.locale !== undefined) {
      if (!host.locale) throw new SlotAssemblyError(`Missing locale provider for '${entry.locale}'`)
      revision()
      kit['t'] = localeSeat(host.locale, entry.locale)
    }
    if (owner.kind === 'chain') kit['matched'] = row().matched
    return { ...kit, ...application?.children(entry), ...injected(), ...owner.injected, ...owner.owner }
  })
  if (application && composite) return composite(values, application.project)
  if (!view) throw new SlotAssemblyError('Missing Solid view')
  const body = view.body(values)
  return view.className === null ? body : <div class={view.className}>{body}</div>
}

/**
 * Mount a native outlet into its existing layout-neutral anchor. Row owners are keyed by
 * registration identity so an insertion or label update never reinitializes a sibling.
 * @param anchor - empty outlet element.
 * @param host - live registry.
 * @param key - declared outlet.
 * @param initial - first committed owner inputs.
 * @param inject - registration injection resolver.
 * @returns update and teardown operations for the parent renderer.
 */
export function mountSolidSlot(
  anchor: HTMLElement, host: SlotRendererHost, key: string, initial: SolidOutletInput, inject: Inject,
): { update: (next: SolidOutletInput) => void; dispose: () => void } {
  const [input, setInput] = createSignal(initial)
  const dispose = render(() => {
    const version = bindSolidSelector(() => registryVersion(host, key))(value => value)
    const revision = bindSolidSelector(() => host.locale ?? noLocale)(value => value.revision)
    const root = bindSolidSelector(() => host.root)(binding => binding)
    const rows = createMemo(() => {
      version()
      // A mixed registration transfers ownership back to the parent at the next commit.
      return initial.application || initial.kind === 'list' || hasSolidViews(host, key) ? selectSlotRows(host, key, input()) : []
    })
    createEffect(() => {
      const first = rows()[0]
      if (!first) return input().moduleName
      if (input().kind !== 'list' && first.entry) return first.entry.module ?? ''
      return undefined
    }, (plugin) => {
      if (plugin === undefined) anchor.removeAttribute('data-plugin')
      else anchor.setAttribute('data-plugin', plugin)
    })
    const failed = () => <div data-plugin="" data-slot-error={key} />
    return <For each={rows()} keyed={row => row.entry ?? row.id}>
      {(row) => {
        const entry = untrack(row).entry
        if (!entry) return failed()
        if (initial.application && !isSolidEntry(entry)) {
          const target = <div style={{ display: 'contents' }} /> as HTMLElement
          createEffect(() => target, node => initial.attach?.(entry, node))
          return target
        }
        if (initial.kind === 'list' && !views.has(entry.component as object)) {
          const target = <div data-plugin={entry.module ?? ''} data-slot-item="" style={{ display: 'contents' }} /> as HTMLElement
          createEffect(() => target, node => initial.attach?.(entry, node))
          return target
        }
        const content = <Errored fallback={(reason) => {
          const error = reason()
          if (error instanceof SlotAssemblyError) throw error
          host.reportEntryError(key, entry, error, { abdicate: input().kind !== 'chain' })
          return failed()
        }}>
          <SolidEntry host={host} entry={entry} input={input} row={row} inject={inject} revision={revision} root={root} />
        </Errored>
        return initial.kind === 'list'
          ? <div data-plugin={entry.module ?? ''} data-slot-item="" style={{ display: 'contents' }}>{content}</div>
          : content
      }}
    </For>
  }, anchor)
  return { update: (next) => { setInput(next); flush() }, dispose }
}
