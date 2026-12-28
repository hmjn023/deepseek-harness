import type { TsdownHooks } from 'tsdown'
import { defaultParallelism } from './parallelism.ts'

/**
 * Bound concurrent Rolldown graphs within one workspace invocation. tsdown
 * starts all package configs together, alongside the aggregate type check.
 * @param slots - maximum simultaneous builds, allowing overlap for file I/O.
 * @throws For a nonpositive or nonintegral limit.
 * @returns hooks for the workspace preset.
 */
export function bundleConcurrency(slots = Math.min(24, 6 * defaultParallelism())): Partial<TsdownHooks> {
  if (!Number.isSafeInteger(slots) || slots < 1) throw new RangeError('Expected a positive bundle limit')
  const waiting: (() => void)[] = []
  return {
    async 'build:before'({ options, buildOptions }) {
      if (slots > 0) slots--
      else await new Promise<void>((resolve) => { waiting.push(resolve) })

      // tsdown's build:done waits for sibling configs in the same package.
      // Return the slot at Rolldown close, before that barrier.
      let released = false
      function release() {
        if (released) return
        released = true
        const next = waiting.shift()
        if (next) next()
        else slots++
      }
      // A watcher may stay open indefinitely. Only throttle its initial
      // module scan, including a scan ending in a compiler error.
      buildOptions.plugins = [buildOptions.plugins, {
        name: 'dsh-bundle-slot',
        ...(options.watch ? { buildEnd: release } : {}),
        closeBundle: release,
      }]
    },
  }
}
