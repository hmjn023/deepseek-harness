import type { Accessor } from 'solid-js'
import type { SolidSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import switchCss from '@deepseek-ai/dsh-client-ui-primitives/src/client/Switch.module.css'
import type { UploadMutation, UploadSettings } from './upload-preference.ts'
import css from './UploadRow.module.css'

/** The row follows the accepted Host configuration even during a rejected write. */
export interface UploadInjected {
  selectUpload: SolidSelector<ConfigFormSnapshot<UploadSettings>>
  selectMutation: SolidSelector<UploadMutation>
  setEnabled(enabled: boolean): Promise<void>
}

/**
 * Render the preference inside the settings row supplied by the Slot host.
 * @param props - stable selection functions, current writer and locale.
 * @returns the row contents.
 */
export function UploadRow(props: Accessor<UploadInjected & PropsLocale<'settings.sessionLog'>>) {
  const upload = props().selectUpload(value => value)
  const busy = props().selectMutation(value => value.busy)
  const checked = () => upload().value?.enabled === true
  return <>
    <div>
      <div class={css.title}>{props().t('title')}</div>
      <div class={css.description}>{props().t('description')}</div>
    </div>
    <button type="button" role="switch" class={switchCss.switch}
      aria-label={props().t('title')} aria-checked={checked() ? 'true' : 'false'}
      disabled={busy() || upload().status !== 'ready' || !upload().writable}
      onClick={() => { void props().setEnabled(!checked()) }}>
      <span class={switchCss.thumb} />
    </button>
  </>
}
