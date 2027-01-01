/** @jsxImportSource @solidjs/web */
/** The agent loop's settings page: how many tool calls one step may run at once. */

import { Show, untrack, type Accessor } from 'solid-js'
import type { SolidSelectors } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { SolidSettingsForm, SolidSettingsValueField } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { formLabels, type AgentLoopSettingsLocaleKey } from './locales.ts'
import type { AgentLoopCardFace } from './agent-loop-card-controller.ts'

/** Props the renderer binds for the agent-loop page. */
export type AgentLoopCardProps =
  PropsRuntime<'plugins.item'>
  & PropsLocale<'settings.agentLoop'>
  & InjectFace<AgentLoopCardFace>

type Inputs = Pick<AgentLoopCardProps, 'view' | 'save' | 'discard' | 'edit' | 'resetField'>
  & SolidSelectors<Pick<AgentLoopCardProps, 'useAgentLoopCard'>>
  & { t: (key: AgentLoopSettingsLocaleKey) => string }

/**
 * Render the agent loop's one-liner or its settings form, as the Plugins page asks.
 * @param props - the view asked for, locale copy, the form snapshot, and its actions.
 * @returns the one-liner, or the form.
 */
export function AgentLoopCard(props: Accessor<Inputs>) {
  const state = untrack(props).selectAgentLoopCard(snapshot => snapshot)
  return <Show when={props().view !== 'summary'} fallback={props().t('description')}>
    <SolidSettingsForm flushStart labels={formLabels(props().t)} state={state()} onSave={props().save} onDiscard={props().discard}>
      <SolidSettingsValueField
        id="plugin-config-agent-loop-parallel"
        label={props().t('maxParallel')}
        hint={props().t('maxParallelHint')}
        overriddenLabel={props().t('overridden')}
        resetLabel={props().t('reset')}
        invalidLabel={props().t('invalidNumber')}
        numeric
        disabled={!state().writable}
        {...state().maxParallelToolCalls}
        onEdit={(text) => { props().edit('maxParallelToolCalls', text) }}
        onReset={() => { props().resetField('maxParallelToolCalls') }}
      />
    </SolidSettingsForm>
  </Show>
}
