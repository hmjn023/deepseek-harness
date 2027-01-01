import { sharedSnapshot } from './snapshot.ts'
import { createEffect, createMemo, createSignal, type Accessor } from 'solid-js'
import type { HostObservable, StandardSourceBinding } from '@deepseek-ai/dsh-client-ui-slots/client'

/** Selecting creates a subscription in the calling Solid owner, never at registration time. */
export type SolidSelector<T> = <S>(select: (snapshot: T) => S, equal?: (a: S, b: S) => boolean) => Accessor<S>

/**
 * Bind a fixed or replaceable snapshot source. Sample again after subscribing to close the
 * gap between first render and commitment. Solid closes the previous subscription on replacement or disposal.
 * @param source - resolves the current source, tracking its identity separately from the selection.
 * @returns a selector whose reads stay reactive throughout the mounted leaf.
 */
export function bindSolidSelector<T>(source: Accessor<HostObservable<T>>): SolidSelector<T> {
  return <S>(select: (snapshot: T) => S, equal: (a: S, b: S) => boolean = Object.is) => {
    const [revision, invalidate] = createSignal(0)
    const snapshot = createMemo(() => {
      revision()
      return source().getSnapshot()
    }, { equals: Object.is })
    createEffect(source, (current) => {
      const refresh = () => { invalidate(value => value + 1) }
      const unsubscribe = sharedSnapshot(current).subscribe(refresh)
      refresh()
      return unsubscribe
    })
    return createMemo<S>(() => select(snapshot()), { equals: equal })
  }
}

type OptionalSelector = <S>(
  select: (snapshot: unknown) => S, equal?: (a: S, b: S) => boolean,
) => Accessor<S | undefined>

const absent: HostObservable<undefined> = {
  getSnapshot: () => undefined,
  subscribe: () => () => {},
}

/**
 * Expose fixed-name standard sources as selectName accessors. Resolve the binding at
 * read time so first Session adoption switches sources without remounting the view.
 * @param binding - current root or Session roster.
 * @returns Solid counterparts of the standard selector hooks.
 */
export function standardSelectors(binding: Accessor<Pick<StandardSourceBinding, 'hooks'> | undefined>): Accessor<object> {
  return createMemo(() => {
    const selectors: Record<string, OptionalSelector> = {}
    for (const name of Object.keys(binding()?.hooks ?? {})) {
      const source = () => binding()?.hooks[name]
      const subscribe = bindSolidSelector(() => source() ?? absent)
      selectors[`select${name[0]?.toUpperCase() ?? ''}${name.slice(1)}`] = (select, equal) =>
        subscribe(value => source() === undefined ? undefined : select(value), (a, b) =>
          a === undefined || b === undefined ? Object.is(a, b) : (equal ?? Object.is)(a, b))
    }
    return selectors
  })
}
