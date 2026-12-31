/** @jsxImportSource @solidjs/web */
import { createEffect, createMemo, createSignal, For, onCleanup, Show, type Accessor } from 'solid-js'
import clsx from 'clsx'
import { createCodeCard } from './code-card.ts'
import { SolidCodeToolbar } from './CodeToolbar.solid.tsx'
import type { CodeToolbarLabels } from './CodeToolbar.tsx'
import { highlightViewport } from './highlight-viewport.ts'
import cardCss from './CodeCard.module.css'
import {
  grammarLoadCount,
  highlightLines,
  subscribeGrammarLoaded,
  supportsHighlighting,
} from './code-highlighting.ts'
import css from './ReadBlock.module.css'

/**
 * Content lines shown before the height cap collapses the middle. Matches
 * TerminalBlock's default so a long read and a long command output cut at the
 * same place in the same flow.
 */
export const DEFAULT_READ_MAX_LINES = 16

/** One line of the read window: its file line number and its text (no trailing newline). */
export interface ReadBlockLine {
  /** 1-based line number in the file (a window past an offset keeps the file's own numbering). */
  number: number
  /** The line's text, already truncated to the read tool's per-line cap. */
  text: string
}

export interface ReadBlockProps {
  /** Banner label (the file path, or a tool-supplied replacement title); omitted draws no label. */
  label?: string | undefined
  /** The returned window's lines, in file order, each keeping its file line number. */
  lines: readonly ReadBlockLine[]
  /** Localized chrome supplied by the owning render site. */
  labels: ReadBlockLabels
  /** Exact total line count in the file, for the "showing N of M" note when the read is a window. */
  totalLines: number
  /** Grammar hint (a file-extension-derived language id); unknown or absent = plain monospace. */
  lang?: string | undefined
  /** Height cap in content lines before the middle collapses (default {@link DEFAULT_READ_MAX_LINES}). */
  maxLines?: number | undefined
  /** Extra class merged onto the wrapper (callers position; this component draws). */
  className?: string | undefined
}

/** Localized chrome for {@link ReadBlock}. */
export interface ReadBlockLabels extends CodeToolbarLabels {
  window: (shown: number, total: number) => string
  copy: string
  copied: string
  collapseAria: string
  expandAria: (hidden: number) => string
  collapse: string
  expand: (hidden: number) => string
}

function plain(lines: readonly ReadBlockLine[]) {
  return lines.map(line => line.text).join('\n')
}

/** Defer tokenization until the reader scrolls the card into view. */
export function readContents(props: Accessor<ReadBlockProps>, host: HTMLDivElement) {
  const lines = createMemo(() => props().lines)
  const raw = createMemo(() => plain(lines()))
  const [activated, activate] = createSignal(typeof IntersectionObserver === 'undefined')
  const [loaded, setLoaded] = createSignal(grammarLoadCount())
  onCleanup(subscribeGrammarLoaded(() => { setLoaded(grammarLoadCount()) }))
  createEffect(() => !activated() && supportsHighlighting(props().lang), (observe) => {
    if (observe) return highlightViewport.observe(host, () => { activate(true) })
  })
  const highlighted = createMemo(() => {
    if (!activated()) return undefined
    loaded()
    return highlightLines(raw(), props().lang)
  })
  createEffect(lines, (items) => {
    const digits = items.reduce((n, line) => Math.max(n, String(line.number).length), 3)
    host.style.setProperty('--dsl-read-gutter', `${String(digits)}ch`)
  })
  const card = createCodeCard(host, lines, () => props().maxLines ?? DEFAULT_READ_MAX_LINES, plain)
  const status = () => lines().length < props().totalLines ? props().labels.window(lines().length, props().totalLines) : undefined
  function line(item: ReadBlockLine, index: Accessor<number>) {
    const spans = () => highlighted()?.[index()]
    return <div class={css.line}>
      <span class={css.gutter} aria-hidden="true">{item.number}</span>
      <span class={css.content}>
        <Show keyed when={spans()} fallback={item.text}>{tokens =>
          <For each={tokens}>{token => <span style={{
            color: token.style.color, 'font-style': token.style.fontStyle,
            'font-weight': token.style.fontWeight, 'text-decoration': token.style.textDecoration?.toString(),
          }}>{token.text}</span>}</For>
        }</Show>
      </span>
    </div>
  }
  return <>
    <SolidCodeToolbar lang={props().lang} title={props().label} status={status()} labels={props().labels}
      copied={card.copied()} wrapped={card.wrapped()} onCopy={lines().length ? card.copy : undefined} onWrap={card.wrap} />
    <div class={cardCss.body}>
      <For each={card.head()}>{line}</For>
      <Show when={card.hidden() > 0}>
        <button type="button" class={css.expand} aria-expanded={card.expanded() ? 'true' : 'false'}
          aria-label={card.expanded() ? props().labels.collapseAria : props().labels.expandAria(card.hidden())}
          onClick={card.fold}>
          {card.expanded() ? props().labels.collapse : props().labels.expand(card.hidden())}
        </button>
      </Show>
      <For each={card.tail()}>{(item, index) => line(item, () => lines().length - card.tail().length + index())}</For>
    </div>
  </>
}

/** Render a line-numbered file window. */
export function SolidReadBlock(props: ReadBlockProps) {
  let host!: HTMLDivElement
  return <div ref={host} class={clsx(cardCss.card, css.block, props.className)} data-read="">
    {readContents(() => props, host)}
  </div>
}
