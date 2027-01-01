/** @jsxImportSource @solidjs/web */
import { createMemo, type Accessor } from 'solid-js'
import clsx from 'clsx'
import { copyKatexAsTex } from './copy-tex.ts'
import { renderSettled, StreamingRenderer, type MarkdownLabels } from './MarkdownText.tsx'
import css from './MarkdownText.module.css'

/**
 * Own the document and incremental parse cache in Solid while projecting existing block components.
 * @param props - document text, rendering phase and stable locale labels.
 * @param project - outlet binder for the shared block renderer.
 * @returns the selectable Markdown document.
 */
export function SolidMarkdownText(
  props: Accessor<{ text: string; streaming: boolean; labels: MarkdownLabels; variant: 'body' | 'compact' }>,
  project: (read: Accessor<ReturnType<typeof renderSettled>>) => (node: HTMLElement) => () => void,
) {
  const streamingLabels = createMemo(() => props().streaming ? props().labels : undefined)
  const stream = createMemo(() => {
    const labels = streamingLabels()
    return labels && new StreamingRenderer(labels, false)
  })
  const bind = project(() => stream()?.render(props().text)
    ?? renderSettled(props().text, props().labels, undefined, undefined, false, false))
  return <div ref={bind} class={clsx(css.markdown, props().variant === 'compact' && css.compact)}
    data-markdown-variant={props().variant === 'compact' ? 'compact' : undefined}
    onCopy={(event) => { copyKatexAsTex(event, event.currentTarget) }} />
}
