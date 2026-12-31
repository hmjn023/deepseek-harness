import { createElement, type ReactElement } from 'react'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { UploadMutation } from './upload-preference.ts'

/** The shell retains the notice after the settings row leaves. */
export interface NoticeInjected {
  hooks: { mutation: ObservableSnapshot<UploadMutation> }
  dismiss(): void
}

type Face = InjectFace<NoticeInjected> & PropsLocale<'settings.sessionLog'>

/**
 * Keep the save outcome visible after settings closes.
 * @param props - mutation hook, dismissal and localized copy.
 * @returns the current toast, or nothing.
 */
export function UploadToast(props: PropsRuntime<'shell.overlay'> & Face): ReactElement | null {
  const { useMutation, dismiss, t } = props
  const state = useMutation(value => value)
  if (state.notice === null) return null
  return createElement(Toast, {
    key: state.sequence, text: t(state.notice), onDone: dismiss,
    ...state.notice === 'saved' ? { tone: 'success' as const } : {},
  })
}
