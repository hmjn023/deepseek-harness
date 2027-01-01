/** @jsxImportSource @solidjs/web */
/** Masked credential presentation with a per-value reveal control in interactive text. */
import { createMemo, createSignal, For, type Accessor } from 'solid-js'
import type { UserTextNodeProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import { MASK } from './credential-masks.ts'
import css from './SecretText.module.css'

const EYE_CONTOUR = 'M1.5 8C2.9 5.25 5.25 3.5 8 3.5C10.75 3.5 13.1 5.25 14.5 8C13.1 10.75 10.75 12.5 8 12.5C5.25 12.5 2.9 10.75 1.5 8Z'
const EYE_PATH = `${EYE_CONTOUR}M10 8C10 9.1 9.1 10 8 10C6.9 10 6 9.1 6 8C6 6.9 6.9 6 8 6C9.1 6 10 6.9 10 8Z`
/** The struck-through glyph drops the pupil so it stays distinct at text size. */
const EYE_OFF_PATH = `${EYE_CONTOUR}M2.5 2.5L13.5 13.5`
const MASK_RUNS = new RegExp(`(\\${MASK}+)`, 'u')

function EyeGlyph(props: { readonly path: string }) {
  return (
    <svg class={css.icon} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width={1.3} stroke-linecap="round" aria-hidden="true">
      <path d={props.path} />
    </svg>
  )
}

/**
 * Split the masked form into kept text and mask runs. Mask runs keep their
 * characters for copying and assistive technology but draw centered marks,
 * because a font's own asterisk sits near the cap height.
 */
function maskedText(masked: string) {
  return <For each={masked.split(MASK_RUNS).filter(Boolean)}>
    {part => <span class={part.startsWith(MASK) ? css.mask : undefined}>{part}</span>}
  </For>
}

export type SecretTextProps = UserTextNodeProps<'secret'> & PropsLocale<typeof NS>

/**
 * Draw one credential masked; interactive text adds a control that reveals or hides this value.
 * Every mount, and every different original value at the same position, starts masked.
 * @param props - masked node, original spelling, interaction mode, and locale seat.
 * @returns an inline masked run with an optional reveal control.
 */
export function SecretText(props: Accessor<SecretTextProps>) {
  // A different source or loss of interactivity always starts a fresh masked run.
  const source = createMemo(() => props().interactive ? props().raw : undefined)
  const disclosure = createMemo(() => {
    source()
    return createSignal(false)
  })
  const revealed = () => disclosure()[0]()
  return (
    <span class={css.secret} data-secret="">
      <span class={css.value}>{revealed() ? props().raw : maskedText(props().node.data.masked)}</span>
      {props().interactive && (
        <button
          type="button"
          class={css.toggle}
          aria-pressed={revealed() ? 'true' : 'false'}
          aria-label={props().t(revealed() ? 'secret.hide' : 'secret.reveal')}
          onClick={() => { disclosure()[1](current => !current) }}
        >
          <EyeGlyph path={revealed() ? EYE_OFF_PATH : EYE_PATH} />
        </button>
      )}
    </span>
  )
}
