/** Browser title selection follows the active main panel without subscribing the frame. */
import { createEffect, type Accessor } from 'solid-js'
import type { SolidSelectors } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'

/** Props for the browser title projection. */
export type DocumentTitleProps = SolidSelectors<Pick<PropsRuntime<'root'>, 'useSessions' | 'usePanelInfo'>> & {
  /** Build-configured or localized product title. */
  productTitle: Accessor<string>
}

/**
 * Project the selected durable session title into the browser title and
 * restore the build-selected product title when unmounted.
 * @param props - Selected session title projection.
 * @returns No rendered content.
 */
export function DocumentTitle(props: DocumentTitleProps): null {
  const { selectSessions, selectPanelInfo, productTitle } = props
  const showSessionTitle = selectPanelInfo(info => info.activePanelId === null)
  const title = selectSessions((state) => {
    const current = Object.values(state.byId)
      .find(session => (session.retainedBy.mainView ?? 0) > 0)?.id
    return current === undefined ? undefined : state.byId[current]?.title
  })
  createEffect(() => ({ product: productTitle(), session: showSessionTitle() ? title() : undefined }), ({ product, session }) => {
    document.title = session === undefined ? product : `${session} — ${product}`
    return () => { document.title = product }
  })
  return null
}
