/** @jsxImportSource @solidjs/web */
import clsx from 'clsx'
import css from './TextShimmer.module.css'

/**
 * Keep one accessible, selectable label and animate a decoration generated from its text.
 * @param props - localized label, owner styling and activity state.
 * @returns the stable label with an optional inert sweep.
 */
export function SolidTextShimmer(props: { text: string; active: boolean; className?: string | undefined }) {
  return <span class={clsx(css.root, props.className)} data-shimmer={props.active ? 'true' : undefined}>
    <span class={css.content}><span class={css.text}>{props.text}</span></span>
    {props.active && <span class={css.decoration} aria-hidden="true" inert>
      <span class={css.sweep}>
        <span class={clsx(css.content, css.highlight)}><span class={css.text} data-shimmer-text={props.text} /></span>
      </span>
    </span>}
  </span>
}
