import { Show, type Accessor } from 'solid-js'
import { SolidToast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SolidSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { UploadMutation } from './upload-preference.ts'

/** The shell retains the notice after the settings row leaves. */
export interface NoticeInjected {
  selectMutation: SolidSelector<UploadMutation>
  dismiss(sequence: number): void
}

/** Preserve a notification across locale changes but restart its lifetime for a new save. */
export function UploadToast(props: Accessor<NoticeInjected & PropsLocale<'settings.sessionLog'>>) {
  const state = props().selectMutation(value => value)
  const dismiss = (sequence: number) => () => { props().dismiss(sequence) }
  return <Show keyed when={state().notice === null ? undefined : state().sequence}>{sequence =>
    <SolidToast text={props().t(state().notice ?? 'failed')}
      tone={state().notice === 'saved' ? 'success' : undefined}
      onDone={dismiss(sequence)} />
  }</Show>
}
