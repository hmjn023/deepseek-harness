/** Compatibility boundary for components still consuming synchronous hook results. */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { HostObservable, SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import { sharedSnapshot } from './snapshot.ts'

/**
 * Bind a synchronous consumer to the same subscription as Solid selectors. Keep the
 * read cache local to a render so a suspended render cannot change a committed read.
 * @param source - observable snapshot source.
 * @returns a hook with stable subscriptions and selection equality.
 */
export function bindSnapshotSelector<T>(source: HostObservable<T>): SnapshotSelectorHook<T> {
  const shared = sharedSnapshot(source)
  const subscribe = (listener: () => void) => shared.subscribe(listener)
  return function useSelector<S>(select: (s: T) => S, equal: (a: S, b: S) => boolean = Object.is): S {
    const committed = useRef<{ value: S } | undefined>(undefined)
    const read = useMemo(() => {
      let cache: { snapshot: T; value: S } | undefined
      return () => {
        const snapshot = shared.getSnapshot()
        if (cache && Object.is(snapshot, cache.snapshot)) return cache.value
        const next = select(snapshot)
        const prior = cache ?? committed.current
        const value = prior && equal(prior.value, next) ? prior.value : next
        cache = { snapshot, value }
        return value
      }
    }, [select, equal, shared])
    const value = useSyncExternalStore(subscribe, read, read)
    useEffect(() => { committed.current = { value } }, [value])
    return value
  }
}
