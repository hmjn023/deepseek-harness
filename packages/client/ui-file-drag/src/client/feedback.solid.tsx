/** File-drag failure presentation in the existing application overlay. */
import { Show, type Accessor } from 'solid-js'
import { SolidToast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SolidSelector } from '@deepseek-ai/dsh-client-ui-renderer/client'

/** Localized transient failure, with identity for restarting its presentation lifetime. */
export interface FileDragFailure {
  readonly text: string
  readonly sequence: number
}

/** Registration-owned feedback source and dismissal callback. */
export interface FileDragFeedbackInjected {
  readonly selectFailure: SolidSelector<FileDragFailure | null>
  readonly dismiss: (sequence: number) => void
}

/** Feedback survives unmounting the originating drag source. */
export function FileDragFeedback(props: Accessor<FileDragFeedbackInjected>) {
  const failure = props().selectFailure(value => value)
  return <Show keyed when={failure()}>{current =>
    <SolidToast text={current.text} onDone={() => { props().dismiss(current.sequence) }} />
  }</Show>
}
