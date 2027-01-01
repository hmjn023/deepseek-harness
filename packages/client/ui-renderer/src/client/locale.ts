import type { HostObservable, LocaleFace, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'

/**
 * Locale `t` seat bindings, cached per (face, namespace, revision). The
 * revision is part of the cache key ON PURPOSE: a locale switch mints a NEW
 * function reference per namespace, so `React.memo` components taking `t`
 * re-render through ordinary shallow comparison — freshness rides identity,
 * no extra invalidation channel. Within one revision the reference is stable
 * (memoized children do not churn on unrelated re-renders).
 */
const localeSeatCache = new WeakMap<LocaleFace, Map<string, { revision: number; t: Translate }>>()

/**
 * Bind a translator for the active dictionary revision.
 * @param face - current locale provider.
 * @param ns - registration namespace.
 * @returns stable translation function until the next revision.
 */
export function localeSeat(face: LocaleFace, ns: string): Translate {
  let perNs = localeSeatCache.get(face)
  if (!perNs) {
    perNs = new Map()
    localeSeatCache.set(face, perNs)
  }
  const revision = face.getSnapshot().revision
  const cached = perNs.get(ns)
  if (cached && cached.revision === revision) return cached.t
  const bound = face.bind(ns)
  // Fresh wrapper per revision: bind() itself may return a stable reference.
  const t: Translate = (key, params) => bound(key, params)
  perNs.set(ns, { revision, t })
  return t
}

const inactiveLocale = { revision: 0 }
/** Inert revision source while no locale provider is installed. */
export const noLocale: HostObservable<{ revision: number }> = {
  getSnapshot: () => inactiveLocale,
  subscribe: () => () => {},
}
