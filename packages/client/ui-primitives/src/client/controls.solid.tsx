/** @jsxImportSource @solidjs/web */
import { createEffect, createMemo, For, omit, onSettled } from 'solid-js'
import { Portal, type JSX } from '@solidjs/web'
import clsx from 'clsx'
import { SolidIcon } from './SolidIcon.solid.tsx'
import type { ButtonVariant } from './Button.tsx'
import type { SwitchProps } from './Switch.tsx'
import button from './Button.module.css'
import toggle from './Switch.module.css'
import toast from './Toast.module.css'

export { SolidIcon }

/** Native button attributes pass through to the focusable element. */
export function SolidButton(props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: 'md' | 'sm'
  icon?: JSX.Element
}) {
  const attrs = omit(props, 'variant', 'size', 'icon', 'children', 'class', 'type')
  return <button {...attrs} type={props.type ?? 'button'}
    class={clsx(button.button, button[props.variant ?? 'ghost'], button[props.size ?? 'md'], props.class)}>
    {props.icon != null && <span class={button.icon}>{props.icon}</span>}
    {props.children}
  </button>
}

/** A controlled switch. The owner publishes the accepted value. */
export function SolidSwitch(props: SwitchProps) {
  let control!: HTMLButtonElement
  onSettled(() => { if (props.autoFocus && !control.disabled) control.focus() })
  return <button ref={control} type="button" role="switch" class={clsx(toggle.switch, props.className)}
    aria-checked={props.checked ? 'true' : 'false'} aria-label={props.label}
    aria-describedby={props.describedBy} title={props.title} disabled={props.disabled ?? false}
    onClick={() => { props.onChange(!props.checked) }}>
    <span class={toggle.thumb} />
  </button>
}

const FADE_MS = 1000

/** One portal per notification. Updating the translation or callback preserves the deadline. */
export function SolidToast(props: {
  text: string
  icon?: JSX.Element
  tone?: 'success' | undefined
  anchor?: HTMLElement | null | undefined
  holdMs?: number | undefined
  actions?: readonly { label: string; prefix?: string; onClick: () => void }[] | undefined
  onDone: () => void
}) {
  const hold = createMemo(() => props.holdMs ?? 3000)
  let banner!: HTMLDivElement
  createEffect(hold, (ms) => {
    const timer = setTimeout(() => { props.onDone() }, ms + FADE_MS)
    return () => { clearTimeout(timer) }
  })
  createEffect(() => props.anchor, (anchor) => {
    if (anchor == null) return
    const measure = () => {
      const rect = anchor.getBoundingClientRect()
      banner.style.left = `${String(rect.left + rect.width / 2)}px`
    }
    measure()
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('resize', measure)
      banner.style.removeProperty('left')
    }
  })
  return <Portal mount={document.body}>
    <div class={toast.toast} role="alert" ref={banner} style={{ '--dsh-toast-hold': `${String(hold())}ms` }}>
      {props.tone === 'success'
        ? <span class={clsx(toast.icon, toast.success)} aria-hidden="true"><SolidIcon glyph="check-circle-outline" /></span>
        : props.icon != null && <span class={toast.icon} aria-hidden="true">{props.icon}</span>}
      <span class={toast.text}>{props.text}<For each={props.actions}>{action => <>
        {action.prefix}<button type="button" class={toast.action} onClick={() => { action.onClick() }}>{action.label}</button>
      </>}</For></span>
    </div>
  </Portal>
}
