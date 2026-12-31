// @vitest-environment jsdom
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { createEffect, createRoot, createSignal, flush } from 'solid-js'
import { bindSolidSelector } from '../../src/client/solid-selector.ts'

const law = 'A mounted owner listens to exactly its current source and publishes only distinct selections.'
type Step = 'mount' | 'release' | 'swap' | 'increment-a' | 'increment-b' | 'same' | 'late'

function model(history: Step[]) {
  let active = false
  let first = true
  let a = 0
  let b = 1
  const seen: number[] = []
  return history.map((step) => {
    const start = step === 'mount' && !active
    if (start) active = true
    if (step === 'release') active = false
    if (step === 'swap') first = !first
    if (step === 'increment-a') a++
    if (step === 'increment-b') b++
    const current = (first ? a : b) % 2
    if (active && (start || seen.at(-1) !== current)) seen.push(current)
    return { listeners: [Number(active && first), Number(active && !first)], seen: [...seen] }
  })
}

function source(value: number) {
  const listeners = new Set<() => void>()
  let stale: (() => void) | undefined
  return {
    listeners,
    getSnapshot: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener); stale = listener }
    },
    add(delta: number) {
      value += delta
      for (const listener of listeners) listener()
    },
    late() { stale?.() },
  }
}

function drive(history: Step[], observe: (key: string, value: unknown) => void) {
  const a = source(0)
  const b = source(1)
  const [current, select] = createSignal(a)
  const seen: number[] = []
  let release: (() => void) | undefined
  try {
    for (const [index, step] of history.entries()) {
      if (step === 'mount') release ??= createRoot((dispose) => {
        const chosen = bindSolidSelector(current)(n => ({ parity: n % 2 }), (x, y) => x.parity === y.parity)
        createEffect(chosen, (value) => { seen.push(value.parity) })
        return dispose
      })
      if (step === 'release') { release?.(); release = undefined }
      if (step === 'swap') select(current() === a ? b : a)
      if (step === 'increment-a') a.add(1)
      if (step === 'increment-b') b.add(1)
      if (step === 'same') current().add(2)
      if (step === 'late') { a.late(); b.late() }
      flush()
      observe(String(index), { listeners: [a.listeners.size, b.listeners.size], seen: [...seen] })
    }
  } finally {
    release?.()
  }
}

oracleProperty<Step[], ReturnType<typeof model>>({
  id: 'solid-selector-lifetime', owns: ['packages/client/ui-renderer/src/client/solid-selector.ts'],
  law: { statement: law, authority: 'packages/client/ui-solid/README.md', limits: 'Two synchronous sources, one owner and a parity selector.' },
  histories: {
    arbitrary: fc.array(fc.constantFrom<Step>('mount', 'release', 'swap', 'increment-a', 'increment-b', 'same', 'late'),
      { minLength: 1, maxLength: 25 }),
    runs: 80, fixedSeeds: [8591],
    fixed: [{ name: 'late callbacks after source changes', history: [
      'mount', 'same', 'swap', 'increment-a', 'late', 'increment-b', 'release', 'late', 'mount', 'release',
    ] }],
  },
  model, driver: drive,
  check: (_, trace, expected) => {
    for (const [i, state] of expected.entries()) {
      const mismatch = differs(String(i), law, trace[i]?.value, state)
      if (mismatch) return mismatch
    }
    return pass
  },
})
