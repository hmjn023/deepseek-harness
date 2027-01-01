// @vitest-environment jsdom
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { flush } from 'solid-js'
import { vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { renderSolid } from '@deepseek-ai/dsh-client-test-runtime/src/solid.ts'
import { en as common } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { TurnRail } from '../../src/client/chat/TurnRail.solid.tsx'
import type { TurnRailItem } from '../../src/client/chat/turn-rail-items.ts'
import { en } from '../../src/client/locale.ts'
import { installTurnNavigatorObserver } from '../turn-navigator-fixture.ts'

const items: TurnRailItem[] = Array.from({ length: 1000 }, (_, index) => ({
  turn: index + 1, prompt: String(index + 1), response: '',
  anchor: { kind: 'loaded', key: `turn:${index + 1}` },
}))
const law = 'Every visible Turn can be activated. A focused mark survives scrolling without mounting the whole outline.'
type Step = { top: number; focus: boolean }
function model(history: Step[]) {
  let focused = 0
  return history.map(({ top, focus }) => {
    const turn = top + 1
    if (focus) focused = turn
    return { focused, activated: turn, bounded: true, visible: true }
  })
}

function drive(history: Step[], observe: (key: string, value: unknown) => void) {
  const observer = installTurnNavigatorObserver(null)
  let activated = 0
  const view = renderSolid(TurnRail, {
    items, t: makeTranslate(en, common), activeTurn: 1, busyTurn: null,
    controls: { current: null }, onNavigate: (item: TurnRailItem) => { activated = item.turn },
  })
  try {
    observer.resize(100)
    flush()
    const scroller = view.container.querySelector('nav > div')
    if (!scroller) throw new Error('missing rail')
    for (const [i, { top, focus }] of history.entries()) {
      scroller.scrollTop = top * 10
      scroller.dispatchEvent(new Event('scroll'))
      flush()
      const button = scroller.querySelector<HTMLButtonElement>(`button[data-index="${top}"]`)
      if (focus) button?.focus()
      button?.click()
      flush()
      const buttons = [...scroller.querySelectorAll('button')]
      const visible = new Set(buttons.map(mark => Number(mark.dataset.index)))
      const current = buttons.find(mark => mark === document.activeElement)
      observe(String(i), {
        focused: current ? Number(current.dataset.index) + 1 : 0, activated,
        bounded: buttons.length <= 21,
        visible: Array.from({ length: 10 }, (_, n) => top + n).every(index => visible.has(index)),
      })
    }
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
}

oracleProperty<Step[], ReturnType<typeof model>>({
  id: 'solid-chat-turn-rail',
  owns: ['packages/client/ui-chat/src/client/chat/TurnRail.solid.tsx'],
  law: { statement: law, authority: 'packages/client/ui-chat/README.md', limits: 'Fixed 100px viewport with 1,000 Turns.' },
  histories: {
    arbitrary: fc.array(fc.record({ top: fc.integer({ min: 0, max: 990 }), focus: fc.boolean() }), { minLength: 1, maxLength: 12 }),
    runs: 24, fixedSeeds: [7483],
    fixed: [{ name: 'focus while crossing both ends', history: [
      { top: 0, focus: true }, { top: 990, focus: false }, { top: 990, focus: true }, { top: 0, focus: false },
    ] }],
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
