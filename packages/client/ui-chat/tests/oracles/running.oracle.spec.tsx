// @vitest-environment jsdom
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { flush } from 'solid-js'
import { vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { renderSolid } from '@deepseek-ai/dsh-client-test-runtime/src/solid.ts'
import { zh as common } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { RunningContents } from '../../src/client/chat/RunningStatus.solid.tsx'
import { zh } from '../../src/client/locale.ts'

const t = makeTranslate(zh, common)
const law = 'Only a visible connected Turn ticks. Holding suppresses the announcement and unmount releases the timer.'
const steps = ['tick', 'pause', 'resume', 'hold', 'show', 'close', 'open'] as const
type Step = typeof steps[number]

function model(history: Step[]) {
  let mounted = true
  let paused = false
  let hidden = false
  let elapsed = 4
  let shown = elapsed
  return history.map((step) => {
    if (step === 'tick') elapsed++
    if (step === 'pause' || step === 'resume') paused = step === 'pause'
    if (step === 'hold' || step === 'show') hidden = step === 'hold'
    if (step === 'open' && !mounted) shown = elapsed
    if (step === 'open' || step === 'close') mounted = step === 'open'
    const live = mounted && !paused && !hidden
    if (live) shown = elapsed
    return { seconds: mounted ? shown : null, timers: Number(live), announcements: Number(mounted && !hidden) }
  })
}

function drive(history: Step[], observe: (key: string, value: unknown) => void) {
  vi.useFakeTimers()
  vi.setSystemTime(5000)
  const props = { paused: false, holding: false, startTime: 1000, t }
  const mount = () => renderSolid(RunningContents, { ...props })
  let view: ReturnType<typeof mount> | undefined
  try {
    view = mount()
    for (const [index, step] of history.entries()) {
      switch (step) {
        case 'tick': vi.advanceTimersByTime(1000); break
        case 'close': view?.unmount(); view = undefined; break
        case 'open': view ??= mount(); break
        case 'hold': props.holding = true; break
        case 'show': props.holding = false; break
        case 'pause': props.paused = true; break
        case 'resume': props.paused = false; break
      }
      if (step !== 'tick') view?.rerender({ ...props })
      flush()
      observe(String(index), {
        seconds: view ? Number(/(\d+)秒/.exec(view.container.textContent)?.[1]) : null,
        timers: vi.getTimerCount(),
        announcements: view?.container.querySelectorAll('[role="status"]').length ?? 0,
      })
    }
  } finally {
    view?.unmount()
    vi.useRealTimers()
  }
}

oracleProperty<Step[], ReturnType<typeof model>>({
  id: 'solid-chat-running-clock',
  owns: ['packages/client/ui-chat/src/client/chat/RunningStatus.solid.tsx'],
  law: { statement: law, authority: 'packages/client/ui-chat/README.md', limits: 'One Turn, whole seconds, under one minute.' },
  histories: {
    arbitrary: fc.array(fc.constantFrom(...steps), { minLength: 1, maxLength: 24 }),
    runs: 48, fixedSeeds: [8129],
    fixed: [{ name: 'resume after hidden ticks', history: ['pause', 'tick', 'hold', 'resume', 'tick', 'show', 'close', 'tick', 'open'] }],
  },
  model, driver: drive,
  check: (_, trace, expected) => {
    for (const [index, state] of expected.entries()) {
      const mismatch = differs(String(index), law, trace[index]?.value, state)
      if (mismatch) return mismatch
    }
    return pass
  },
})
