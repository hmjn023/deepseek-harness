/** @jsxImportSource @solidjs/web */
import { Show, type Accessor } from 'solid-js'
import { SolidIcon, SolidToast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SolidSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DesktopChannelSnapshot } from './desktop-channel-source.ts'

/** Shell-owned operation feedback that survives closing Settings. */
export interface DesktopChannelToastInjected {
  selectChannel: SolidSelector<DesktopChannelSnapshot>
  dismiss(sequence: number): void
  openConfiguration(): void
}

/** Each result owns its timer, including the longer configuration warning. */
export function DesktopChannelToast(props: Accessor<DesktopChannelToastInjected & PropsLocale<'settings'>>) {
  const notice = props().selectChannel(value => value.notice, (a, b) => a?.sequence === b?.sequence)
  const dismiss = (sequence: number) => () => { props().dismiss(sequence) }
  return <Show keyed when={notice()}>{result =>
    <SolidToast text={props().t(`desktop.channel.result.${result.outcome}`)}
      {...result.outcome === 'configuration' ? { holdMs: 10_000,
        actions: [{ label: props().t('desktop.channel.details'), onClick: () => { props().openConfiguration() } }] } : {}}
      tone={result.outcome === 'applied' ? 'success' : undefined}
      icon={<SolidIcon glyph="warning-outline" />}
      onDone={dismiss(result.sequence)} />
  }</Show>
}
