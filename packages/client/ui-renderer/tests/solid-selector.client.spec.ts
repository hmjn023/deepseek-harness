import { createEffect, createRoot, createSignal, flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { bindSolidSelector } from '../src/client/solid-selector.ts'

function source(initial: number, atSubscribe = initial) {
  let snapshot = { count: initial }
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    subscribe: vi.fn((listener: () => void) => {
      // Simulate a write between initial read and subscription without a notification.
      snapshot = { count: atSubscribe }
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }),
    write(count: number) {
      snapshot = { count }
      for (const listener of listeners) listener()
    },
    listeners,
  }
}

it('samples after subscribing and only publishes unequal selections', () => {
  const store = source(0, 1)
  const publish = vi.fn((_value: { parity: number }) => {})
  const dispose = createRoot((dispose) => {
    const parity = bindSolidSelector(() => store)(s => ({ parity: s.count % 2 }), (a, b) => a.parity === b.parity)
    createEffect(parity, publish)
    return dispose
  })
  try {
    flush()
    expect(publish.mock.calls.at(-1)?.[0]).toEqual({ parity: 1 })
    publish.mockClear()
    store.write(3)
    flush()
    expect(publish).not.toHaveBeenCalled()
    store.write(4)
    flush()
    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish.mock.calls[0]?.[0]).toEqual({ parity: 0 })
    expect(store.subscribe).toHaveBeenCalledTimes(1)
  } finally {
    dispose()
  }
  expect(store.listeners.size).toBe(0)
})

it('releases the old source on replacement and the current one on disposal', () => {
  const first = source(1)
  const second = source(2)
  const { dispose, count, switchTo } = createRoot((dispose) => {
    const [current, switchTo] = createSignal(first)
    return { dispose, switchTo, count: bindSolidSelector(current)(s => s.count) }
  })
  try {
    flush()
    expect(count()).toBe(1)
    expect(first.listeners.size).toBe(1)
    switchTo(second)
    flush()
    expect(first.listeners.size).toBe(0)
    expect(second.listeners.size).toBe(1)
    first.write(9)
    flush()
    expect(count()).toBe(2)
    second.write(3)
    flush()
    expect(count()).toBe(3)
  } finally {
    dispose()
  }
  expect(second.listeners.size).toBe(0)
})
