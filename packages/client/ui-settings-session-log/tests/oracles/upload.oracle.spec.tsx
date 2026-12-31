// @vitest-environment jsdom
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { flush } from 'solid-js'
import { renderSolid } from '@deepseek-ai/dsh-client-test-runtime/src/solid.ts'
import { UploadRow } from '../../src/client/UploadRow.solid.tsx'
import { UploadToast } from '../../src/client/UploadToast.solid.tsx'
import { en } from '../../src/client/locales.ts'
import { fixture } from '../fixture.client.ts'

const steps = ['toggle', 'accept', 'refuse', 'reject', 'close', 'open', 'lock', 'unlock', 'dismiss', 'late'] as const
type Step = typeof steps[number]
const law = 'Only accepted writes change the switch. A single pending save and its notice outlive the panel.'

function model(history: Step[]) {
  let open = true
  let writable = true
  let enabled = true
  let pending = false
  let writes = 0
  let notice: string | null = null
  return history.map((step) => {
    if (step === 'close' || step === 'open') open = step === 'open'
    if (step === 'lock' || step === 'unlock') writable = step === 'unlock'
    if (step === 'dismiss') notice = null
    if (step === 'toggle' && open && writable && !pending) {
      pending = true
      notice = null
      writes++
    }
    if (pending && (step === 'accept' || step === 'refuse' || step === 'reject')) {
      pending = false
      if (step === 'accept') enabled = !enabled
      notice = step === 'accept' ? en.saved : en.failed
    }
    return {
      checked: open ? String(enabled) : null, disabled: open ? pending || !writable : null, writes, notice,
    }
  })
}

async function drive(history: Step[], observe: (key: string, value: unknown) => void) {
  const { formState, set, props, preference } = fixture()
  let gate = Promise.withResolvers<boolean>()
  let saving: Promise<void> | undefined
  set.mockImplementation(() => gate.promise)
  const mount = () => renderSolid(UploadRow, { ...props, setEnabled: (enabled: boolean) => {
    saving = props.setEnabled(enabled)
    return saving
  } })
  const toast = renderSolid(UploadToast, props)
  let row: ReturnType<typeof mount> | undefined
  const button = () => row?.container.querySelector<HTMLButtonElement>('[role=switch]')
  try {
    row = mount()
    for (const [i, step] of history.entries()) {
      if (step === 'toggle') button()?.click()
      if (step === 'close') { row?.unmount(); row = undefined }
      if (step === 'open') row ??= mount()
      if (step === 'lock' || step === 'unlock') formState.update((state) => { state.writable = step === 'unlock' })
      if (step === 'dismiss' || step === 'late') props.dismiss(preference.state.getSnapshot().sequence - Number(step === 'late'))
      if (saving && (step === 'accept' || step === 'refuse' || step === 'reject')) {
        const requested = set.mock.calls.at(-1)?.[1]
        if (step === 'accept') formState.update((state) => { state.value = { enabled: requested === true } })
        if (step === 'reject') gate.reject(new Error('offline'))
        else gate.resolve(step === 'accept')
        await saving
        saving = undefined
        gate = Promise.withResolvers<boolean>()
      }
      flush()
      observe(String(i), {
        checked: button()?.getAttribute('aria-checked') ?? null, disabled: button()?.disabled ?? null,
        writes: set.mock.calls.length, notice: document.querySelector('[role=alert]')?.textContent ?? null,
      })
    }
  } finally {
    row?.unmount()
    toast.unmount()
    gate.resolve(false)
    await saving
  }
}

oracleProperty<Step[], ReturnType<typeof model>>({
  id: 'solid-upload-preference',
  owns: ['packages/client/ui-settings-session-log/src/client/UploadRow.solid.tsx',
    'packages/client/ui-settings-session-log/src/client/UploadToast.solid.tsx',
    'packages/client/ui-settings-session-log/src/client/upload-preference.ts'],
  law: { statement: law, authority: 'packages/client/ui-settings-session-log/README.md', limits: 'One form, explicit completions and timer callbacks.' },
  histories: {
    arbitrary: fc.array(fc.constantFrom(...steps), { minLength: 1, maxLength: 18 }),
    runs: 64, fixedSeeds: [4391],
    fixed: [
      { name: 'pending while closed', history: ['toggle', 'toggle', 'close', 'accept', 'open', 'dismiss'] },
      { name: 'failure and retry', history: ['lock', 'toggle', 'unlock', 'toggle', 'refuse', 'toggle', 'reject', 'toggle', 'accept', 'late'] },
    ],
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
