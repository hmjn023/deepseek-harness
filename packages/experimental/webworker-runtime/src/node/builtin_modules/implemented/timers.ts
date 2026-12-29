/** The callback timers used by Chokidar in the worker. */

/**
 * Schedule a callback using the active worker clock.
 * @param callback - Work to run after the delay.
 * @param delay - Time to wait in milliseconds.
 * @returns The worker timer handle.
 */
export function setTimeout(callback: () => void, delay?: number): ReturnType<typeof globalThis.setTimeout> {
  return globalThis.setTimeout(callback, delay)
}

/**
 * Cancel a timeout using the same worker clock.
 * @param timer - Handle returned by setTimeout.
 */
export function clearTimeout(timer: Parameters<typeof globalThis.clearTimeout>[0]): void {
  globalThis.clearTimeout(timer)
}

/** The worker loader hands the default export to CommonJS imports. */
export const __esModule = true

/** Worker timers return the platform's own handle and omit Node's promisify extension. */
type NodeFace = Partial<Pick<typeof import('node:timers'), 'clearTimeout'>> & { setTimeout: typeof setTimeout }

/** Timer functions for require('node:timers'). */
export default { setTimeout, clearTimeout } satisfies NodeFace
