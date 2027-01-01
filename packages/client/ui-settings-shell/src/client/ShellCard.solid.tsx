/** @jsxImportSource @solidjs/web */
/** The shell executor's settings page: the limits every command the agent runs is bound by. */

import { Show, untrack, type Accessor } from 'solid-js'
import type { SolidSelectors } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { SolidSettingsForm, SolidSettingsValueField } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { formLabels, type ShellSettingsLocaleKey } from './locales.ts'
import type { ShellCardFace } from './shell-card-controller.ts'

/** Props the renderer binds for the shell page. */
export type ShellCardProps =
  PropsRuntime<'plugins.item'>
  & PropsLocale<'settings.shell'>
  & InjectFace<ShellCardFace>

type Inputs = Pick<ShellCardProps, 'view' | 'save' | 'discard' | 'edit' | 'resetField'>
  & SolidSelectors<Pick<ShellCardProps, 'useShellCard'>>
  & { t: (key: ShellSettingsLocaleKey) => string }

/**
 * Render the shell executor's one-liner or its settings form, as the Plugins page asks.
 * @param props - the view asked for, locale copy, the form snapshot, and its actions.
 * @returns the one-liner, or the form.
 */
export function ShellCard(props: Accessor<Inputs>) {
  const state = untrack(props).selectShellCard(snapshot => snapshot)
  return <Show when={props().view !== 'summary'} fallback={props().t('description')}>
    <SolidSettingsForm flushStart labels={formLabels(props().t)} state={state()} onSave={props().save} onDiscard={props().discard}>
      <SolidSettingsValueField
        id="plugin-config-shell-timeout"
        label={props().t('timeoutMs')}
        hint={props().t('timeoutMsHint')}
        overriddenLabel={props().t('overridden')}
        resetLabel={props().t('reset')}
        invalidLabel={props().t('invalidNumber')}
        numeric
        disabled={!state().writable}
        {...state().timeoutMs}
        onEdit={(text) => { props().edit('timeoutMs', text) }}
        onReset={() => { props().resetField('timeoutMs') }}
      />
      <SolidSettingsValueField
        id="plugin-config-shell-output"
        label={props().t('maxOutputBytes')}
        hint={props().t('maxOutputBytesHint')}
        overriddenLabel={props().t('overridden')}
        resetLabel={props().t('reset')}
        invalidLabel={props().t('invalidNumber')}
        numeric
        disabled={!state().writable}
        {...state().maxOutputBytes}
        onEdit={(text) => { props().edit('maxOutputBytes', text) }}
        onReset={() => { props().resetField('maxOutputBytes') }}
      />
    </SolidSettingsForm>
  </Show>
}
