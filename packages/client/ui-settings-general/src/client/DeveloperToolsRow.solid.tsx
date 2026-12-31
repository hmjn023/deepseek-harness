/** @jsxImportSource @solidjs/web */
import { createSignal, type Accessor } from 'solid-js'
import { SolidSwitch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SolidSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './DeveloperToolsRow.module.css'

/** Accepted setting and ordered mutation supplied by the settings owner. */
export interface DeveloperToolsRowInjected {
  selectDeveloperTools: SolidSelector<boolean>
  setEnabled(enabled: boolean): Promise<void>
}

/** Keep the accepted preference visible until the Host confirms the write. */
export function DeveloperToolsRow(props: Accessor<DeveloperToolsRowInjected & PropsLocale<'settings'>>) {
  const enabled = props().selectDeveloperTools(value => value)
  const [status, setStatus] = createSignal<'idle' | 'saving' | 'failed'>('idle')
  let pending = false
  async function change(next: boolean) {
    if (pending) return
    pending = true
    setStatus('saving')
    try {
      await props().setEnabled(next)
      setStatus('idle')
    } catch {
      setStatus('failed')
    } finally {
      pending = false
    }
  }
  function request(next: boolean): void { void change(next) }
  return <>
    <div>
      <div class={css.title}>{props().t('developerTools.title')}</div>
      <div class={css.description}>{props().t('developerTools.description')}</div>
      {status() === 'failed' && <div role="alert">{props().t('developerTools.error')}</div>}
    </div>
    <SolidSwitch checked={enabled()} disabled={status() === 'saving'} label={props().t('developerTools.title')}
      onChange={request} />
  </>
}
