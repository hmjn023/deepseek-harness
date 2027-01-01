import type { HostObservable, SlotRendererHost } from '@deepseek-ai/dsh-client-ui-slots/client'

type Listener = () => void
const sources = new WeakMap<object, HostObservable<unknown>>()

/**
 * Share a single upstream subscription across Solid owners and legacy consumers.
 * Reads stay synchronous even when a source publishes before the next Solid flush.
 * @param source - observable with a stable identity.
 * @returns a lazy observable that disconnects when the last consumer leaves.
 */
export function sharedSnapshot<T>(source: HostObservable<T>): HostObservable<T> {
  const cached = sources.get(source)
  if (cached) return cached as HostObservable<T>
  const listeners = new Set<Listener>()
  let release: Listener | undefined
  let generation = 0
  const snapshot: HostObservable<T> = {
    getSnapshot: () => source.getSnapshot(),
    subscribe(listener) {
      const notify = () => { listener() }
      listeners.add(notify)
      if (listeners.size === 1) {
        const current = ++generation
        try {
          release = source.subscribe(() => {
            if (current !== generation) return
            for (const active of [...listeners]) {
              if (listeners.has(active)) active()
            }
          })
        } catch (error) {
          listeners.delete(notify)
          throw error
        }
      }
      return () => {
        if (!listeners.delete(notify) || listeners.size > 0) return
        generation++
        const stop = release
        release = undefined
        stop?.()
      }
    },
  }
  sources.set(source, snapshot)
  return snapshot
}

const slots = new WeakMap<SlotRendererHost, Map<string, HostObservable<number>>>()
const factories = new WeakMap<SlotRendererHost, Map<string, HostObservable<number>>>()

/**
 * Adapt the two independent registry clocks to the same observable contract as stores.
 * @param host - registry for this application.
 * @param key - declared slot or factory name.
 * @param kind - namespace of the version counter.
 * @returns stable version source for this registry and name.
 */
export function registryVersion(
  host: SlotRendererHost, key: string, kind: 'slot' | 'factory' = 'slot',
): HostObservable<number> {
  const cache = kind === 'slot' ? slots : factories
  let names = cache.get(host)
  if (!names) {
    names = new Map()
    cache.set(host, names)
  }
  let source = names.get(key)
  if (!source) {
    source = kind === 'slot'
      ? { getSnapshot: () => host.getVersion(key), subscribe: listener => host.subscribe(key, listener) }
      : { getSnapshot: () => host.getFactoryVersion(key), subscribe: listener => host.subscribeFactory(key, listener) }
    names.set(key, source)
  }
  return source
}
