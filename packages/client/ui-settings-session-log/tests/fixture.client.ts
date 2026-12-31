import { vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime/src/translate.ts'
import { bindSolidSelector } from '@deepseek-ai/dsh-client-test-runtime/src/solid.ts'
import { en } from '../src/client/locales.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import { UploadPreference, type UploadSettings } from '../src/client/upload-preference.ts'

/** Create a fresh, controllable Host form for a single mount or history. */
export function fixture(writable = true) {
  const formState = createSnapshotStore<ConfigFormSnapshot<UploadSettings>>({
    status: 'ready', value: { enabled: true }, base: {}, user: {}, revision: 0, writable,
  })
  const set = vi.fn(async (_field: string, enabled: unknown) => {
    formState.update((state) => { state.value = { enabled: enabled === true } })
    return true
  })
  const form: ConfigForm<UploadSettings> = {
    getSnapshot: () => formState.getSnapshot(), subscribe: listener => formState.subscribe(listener),
    set, unset: vi.fn(), mutate: vi.fn(),
  }
  const preference = new UploadPreference(form)
  const props = {
    selectUpload: bindSolidSelector(() => formState), selectMutation: bindSolidSelector(() => preference.state),
    setEnabled: (enabled: boolean) => preference.setEnabled(enabled), dismiss: (sequence: number) => { preference.dismiss(sequence) },
    t: makeTranslate(en),
  }
  return { formState, set, preference, props }
}
