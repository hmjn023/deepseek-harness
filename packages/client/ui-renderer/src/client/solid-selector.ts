import { createEffect, createMemo, createSignal, type Accessor } from 'solid-js'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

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
      const unsubscribe = current.subscribe(refresh)
      refresh()
      return unsubscribe
    })
    return createMemo<S>(() => select(snapshot()), { equals: equal })
  }
}
