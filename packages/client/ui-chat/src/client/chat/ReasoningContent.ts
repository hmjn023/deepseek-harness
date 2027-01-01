/** Official reasoning content and its default Body Slot adapter. */
import { createMemo, type Accessor } from 'solid-js'
import type { SolidProjection } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { SolidMarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { FactoryComponentPropsOf, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { markdownLabels } from '../markdown-labels.ts'

type ReasoningBodyProps = PropsRuntime<'conversation.chat.reasoning.body'> & PropsRenderFactories

/**
 * Render compact reasoning with caller-supplied labels or Chat's defaults.
 * @param props - display text, streaming state, optional localized labels, and the Factory's locale seat; no Session is required.
 * @param project - binder for the Markdown block renderers.
 * @returns the standard reasoning content; supplied labels are used without merging defaults.
 */
export function ReasoningContent(
  props: Accessor<FactoryComponentPropsOf<'conversation.chat.reasoning.content'>>, project: SolidProjection,
): ReturnType<typeof SolidMarkdownText> {
  const t = createMemo(() => props().t)
  const supplied = createMemo(() => props().labels)
  const labels = createMemo(() => supplied() ?? markdownLabels(t()))
  return SolidMarkdownText(() => ({ text: props().text, streaming: props().running, labels: labels(), variant: 'compact' }), project)
}

/**
 * Render the default Body through the same Factory available to third-party wrappers.
 * @param props - display-ready reasoning and the framework's Factory renderer.
 * @returns an occurrence of the official reasoning Content Factory.
 */
export function DefaultReasoningBody(props: ReasoningBodyProps): ReturnType<ReasoningBodyProps['renderFactorySlot']> {
  const { text, running, renderFactorySlot } = props
  return renderFactorySlot('conversation.chat.reasoning.content', { text, running })
}
