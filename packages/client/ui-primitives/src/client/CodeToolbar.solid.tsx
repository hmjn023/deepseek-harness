/** @jsxImportSource @solidjs/web */
import { createEffect, createSignal, Show } from 'solid-js'
import { Portal } from '@solidjs/web'
import { SolidIcon } from './controls.solid.tsx'
import type { CodeToolbarLabels } from './CodeToolbar.tsx'
import { supportsHighlighting } from './code-highlighting.ts'
import { pointerModality } from './input-modality.ts'
import { placeTooltip } from './tooltip-placement.ts'
import css from './CodeCard.module.css'
import tooltip from './Tooltip.module.css'

function Tool(props: {
  icon: Parameters<typeof SolidIcon>[0]['glyph']
  label: string
  hint: string
  pressed?: boolean
  onClick(): void
}) {
  const [visible, setVisible] = createSignal(false)
  let button!: HTMLButtonElement
  let bubble!: HTMLSpanElement
  const close = () => { setVisible(false) }
  createEffect(() => visible() ? props.hint : undefined, (hint) => {
    if (hint === undefined) return
    const rect = bubble.getBoundingClientRect()
    const { left, top, side } = placeTooltip({
      anchor: button.getBoundingClientRect(), width: rect.width, height: rect.height,
      viewportWidth: window.innerWidth, viewportHeight: window.innerHeight, side: 'top', align: 'center', gap: 8,
    })
    bubble.dataset.side = side
    bubble.style.left = `${String(left)}px`
    bubble.style.top = `${String(top)}px`
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  })
  return <>
    <button type="button" class={css.action} ref={button} aria-label={props.label}
      aria-pressed={props.pressed === undefined ? undefined : props.pressed ? 'true' : 'false'}
      onPointerEnter={(event) => { if (event.pointerType !== 'touch') setVisible(true) }} onPointerLeave={close}
      onFocus={() => { if (!pointerModality()) setVisible(true) }} onBlur={close}
      onKeyDown={(event) => { if (event.key === 'Escape') close() }}
      onClick={() => { close(); props.onClick() }}>
      <SolidIcon glyph={props.icon} size={14} />
    </button>
    <Show when={visible()}>
      <Portal mount={document.body}>
        <span ref={bubble} class={tooltip.bubble} data-portal="true" data-align="center" role="tooltip">
          <span class={tooltip.label}>{props.hint}</span>
        </span>
      </Portal>
    </Show>
  </>
}

/** Shared language heading and accessible copy and wrap controls for code cards. */
export function SolidCodeToolbar(props: {
  lang: string | undefined
  labels: CodeToolbarLabels & { copy: string; copied: string }
  title?: string | undefined
  status?: string | undefined
  copied: boolean
  wrapped: boolean
  onCopy: (() => void) | undefined
  onWrap: () => void
}) {
  function write(): void { props.onCopy?.() }
  const copy = () => props.copied ? props.labels.copied : props.labels.copy
  return <div class={css.header} data-code-block-banner="">
    <div class={css.heading}>
      <span class={css.language}>{supportsHighlighting(props.lang) ? props.lang : props.labels.codeLabel}</span>
      {props.title !== undefined && <span class={css.title} title={props.title}>{props.title}</span>}
    </div>
    <div class={css.actions}>
      {props.status !== undefined && <span class={css.status}>{props.status}</span>}
      <Tool label={props.labels.wrapLabel} hint={props.wrapped ? props.labels.unwrapLabel : props.labels.wrapLabel}
        icon={props.wrapped ? 'nowrap-fill' : 'wrap-fill'} pressed={props.wrapped} onClick={props.onWrap} />
      <Show when={props.onCopy !== undefined}>
        <Tool label={copy()} hint={copy()} icon={props.copied ? 'check-outline' : 'copy-outline'} onClick={write} />
      </Show>
    </div>
  </div>
}
