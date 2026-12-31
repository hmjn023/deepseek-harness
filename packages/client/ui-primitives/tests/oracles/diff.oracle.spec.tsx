// @vitest-environment jsdom
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { createSignal, flush } from 'solid-js'
import { render } from '@solidjs/web'
import { SolidDiffBlock } from '../../src/client/DiffBlock.solid.tsx'
import { diffBlockLabels } from '../labels.client.ts'

const law = 'The cap counts the path, keeps both ends, and never changes the source when wrapping or folding.'
type Step = 'fold' | 'wrap' | 'shrink' | 'grow' | 'clear' | 'restore'
const lines = ['example.ts', 'one', 'two', 'three', 'four', 'five', 'six']

function model(history: Step[]) {
  let expanded = false
  let wrapped = false
  let visible = true
  let limit = 3
  return history.map((step) => {
    if (step === 'clear') { visible = false; expanded = false; wrapped = false }
    if (step === 'restore') visible = true
    if (step === 'shrink') limit = 3
    if (step === 'grow') limit = 8
    if (!visible) return null
    if (step === 'fold' && limit < lines.length) expanded = !expanded
    if (step === 'wrap') wrapped = !wrapped
    return {
      rows: expanded || limit >= lines.length ? lines : ['example.ts', 'one', 'six'],
      expanded: limit >= lines.length ? null : String(expanded), wrapped: String(wrapped),
    }
  })
}

function drive(history: Step[], observe: (key: string, value: unknown) => void) {
  const container = document.body.appendChild(document.createElement('div'))
  const original = [{ path: 'example.ts', oldText: null, newText: 'one\ntwo\nthree\nfour\nfive\nsix' }]
  const [diffs, setDiffs] = createSignal(original)
  const [limit, setLimit] = createSignal(3)
  const dispose = render(() => SolidDiffBlock({
    get diffs() { return diffs() }, get maxLines() { return limit() }, labels: diffBlockLabels,
  }), container)
  try {
    flush()
    for (const [index, step] of history.entries()) {
      if (step === 'clear') setDiffs([])
      if (step === 'restore') setDiffs(original)
      if (step === 'shrink' || step === 'grow') setLimit(step === 'shrink' ? 3 : 8)
      if (step === 'fold') container.querySelector<HTMLButtonElement>('[aria-expanded]')?.click()
      if (step === 'wrap') container.querySelector<HTMLButtonElement>('[aria-pressed]')?.click()
      flush()
      const card = container.querySelector('[data-diff]')
      observe(String(index), card === null ? null : {
        rows: Array.from(card.querySelectorAll('[class*="_line_"]'), line => line.textContent),
        expanded: card.querySelector('[aria-expanded]')?.getAttribute('aria-expanded') ?? null,
        wrapped: card.getAttribute('data-code-wrap'),
      })
    }
  } finally {
    dispose()
    container.remove()
  }
}

oracleProperty<Step[], ReturnType<typeof model>>({
  id: 'solid-diff-block', owns: ['packages/client/ui-primitives/src/client/DiffBlock.solid.tsx'],
  law: { statement: law, authority: 'packages/client/ui-primitives/tests/diff-block.client.spec.tsx', limits: 'One created file, odd cap or uncapped.' },
  histories: {
    arbitrary: fc.array(fc.constantFrom<Step>('fold', 'wrap', 'clear', 'restore', 'shrink', 'grow'), { minLength: 1, maxLength: 14 }),
    runs: 48, fixedSeeds: [2299],
    fixed: [{ name: 'preserve state until removal', history: ['fold', 'grow', 'wrap', 'shrink', 'clear', 'restore', 'wrap'] }],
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
