// @vitest-environment jsdom
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { createSignal, flush } from 'solid-js'
import { render } from '@solidjs/web'
import { SolidSettingsForm } from '../../src/client/settings-form/Form.solid.tsx'
import type { SettingsFormShell } from '../../src/client/settings-form/form-model.ts'

const law = 'Only a served, writable, valid, dirty form can submit while idle. Only leaving the page discards its draft.'
const steps = ['clean', 'edit', 'invalid', 'saving', 'denied', 'offline', 'failed', 'save', 'leave', 'enter'] as const
type Step = typeof steps[number]
type Mode = Exclude<Step, 'save' | 'leave' | 'enter'>

function model(history: Step[]) {
  let mode: Mode = 'clean'
  let mounted = true
  let saves = 0
  let discards = 0
  return history.map((step) => {
    if (step === 'leave' && mounted) discards++
    if (step === 'enter' || step === 'leave') mounted = step === 'enter'
    else if (step !== 'save') mode = step
    const allowed = mounted && (mode === 'edit' || mode === 'failed')
    if (step === 'save' && allowed) saves++
    return { saves, discards, allowed, visible: mounted && mode !== 'offline' }
  })
}

function snapshot(mode: Mode): SettingsFormShell {
  return {
    available: mode !== 'offline', writable: mode !== 'denied', dirty: mode !== 'clean',
    invalid: mode === 'invalid', saving: mode === 'saving', failed: mode === 'failed',
  }
}

function drive(history: Step[], observe: (key: string, value: unknown) => void) {
  const node = document.body.appendChild(document.createElement('div'))
  const [state, setState] = createSignal(snapshot('clean'))
  let saves = 0
  let discards = 0
  const mount = () => render(() => SolidSettingsForm({
    get state() { return state() },
    labels: { save: 'Save', saving: 'Saving', unavailable: 'Offline', readOnly: 'Read only', saveFailed: 'Failed' },
    children: 'Editor',
    onSave: () => { saves++ }, onDiscard: () => { discards++ },
  }), node)
  let dispose: (() => void) | undefined
  try {
    dispose = mount()
    for (const [index, step] of history.entries()) {
      if (step === 'enter') dispose ??= mount()
      else if (step === 'leave') { dispose?.(); dispose = undefined }
      else if (step !== 'save') setState(snapshot(step))
      flush()
      const button = node.querySelector('button')
      if (step === 'save') button?.click()
      observe(String(index), { saves, discards, allowed: button?.disabled === false, visible: button !== null })
    }
  } finally {
    dispose?.()
    node.remove()
  }
}

oracleProperty<Step[], ReturnType<typeof model>>({
  id: 'solid-settings-form',
  owns: ['packages/client/ui-primitives/src/client/settings-form/Form.solid.tsx'],
  law: { statement: law, authority: 'packages/client/ui-primitives/README.md', limits: 'One page with a staged numeric field.' },
  histories: {
    arbitrary: fc.array(fc.constantFrom(...steps), { minLength: 1, maxLength: 24 }),
    runs: 48, fixedSeeds: [5821],
    fixed: [{ name: 'retry after failure', history: ['edit', 'save', 'saving', 'save', 'failed', 'save', 'offline', 'leave', 'enter'] }],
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
