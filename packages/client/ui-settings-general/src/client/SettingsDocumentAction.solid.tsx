/** @jsxImportSource @solidjs/web */
import { createEffect, Show, type Accessor } from 'solid-js'
import { SolidButton } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SolidSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SettingsDocumentState, SettingsDocumentStore } from './settings-document-store.ts'
import css from './SettingsDocumentAction.module.css'

/** Provider metadata and action state owner. */
export interface SettingsDocumentActionInjected {
  controller: SettingsDocumentStore
  selectDocument: SolidSelector<SettingsDocumentState>
}

/** Locale and document state for the header action. */
export type SettingsDocumentActionProps = PropsLocale<'settings'> & SettingsDocumentActionInjected

/** Only a file-backed provider may show the open-document action. */
export function SettingsDocumentAction(props: Accessor<SettingsDocumentActionProps>) {
  const state = props().selectDocument(value => value)
  createEffect(() => props().controller, (controller) => { void controller.load() })
  function open(): void { void props().controller.open() }
  return <Show when={state().status === 'ready'}>
    {state().error !== null && <span class={css.error} role="alert">{props().t('openDocument.error')}</span>}
    <SolidButton variant="outline" size="sm" disabled={state().opening}
      onClick={open}>
      {props().t('openDocument')}
    </SolidButton>
  </Show>
}
