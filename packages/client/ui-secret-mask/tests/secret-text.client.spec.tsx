// @vitest-environment jsdom
/** The masked credential renderer: reveal control, accessible names, and reset to masked. */
import { renderSolid } from '@deepseek-ai/dsh-client-test-runtime/src/solid.ts'
import { flush } from 'solid-js'
import { onTestFinished, describe, expect, it } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { SecretText, type SecretTextProps as Props } from '../src/client/SecretText.solid.tsx'
import { en, zh } from '../src/client/locales.ts'

function mount(initial: Props) {
  const view = renderSolid(SecretText, initial)
  onTestFinished(view.unmount)
  return {
    ...view,
    button: (label: string) => {
      const button = view.container.querySelector('button')
      if (!button || button.getAttribute('aria-label') !== label) throw new Error(`Missing button: ${label}`)
      return button
    },
  }
}

function click(button: HTMLButtonElement) {
  button.click()
  flush()
}

// Assembled at run time so the repository holds no literal in a credential format.
const KEY = ['sk', '-', '0123456789abcdef0123456789abcdef'].join('')
const OTHER = ['sk', '-', 'fedcba9876543210fedcba9876543210'].join('')
const masked = (value: string): string => value.slice(0, 8) + '*'.repeat(value.length - 8)

function props(raw: string, interactive: boolean, dictionary: Record<string, string> = zh): Props {
  // The component reads only these owner and locale seats.
  return {
    node: { id: 'secret', start: 0, end: raw.length, data: { masked: masked(raw) } },
    raw, interactive, t: makeTranslate(dictionary),
  } as Props
}

describe('SecretText', () => {
  it('draws only the masked form without a control in non-interactive text', () => {
    const view = mount(props(KEY, false))
    const run = view.container.querySelector('[data-secret]')!
    expect(run.textContent).toBe(masked(KEY))
    expect(view.container.querySelector('button')).toBeNull()
  })

  it('reveals and hides the value from its own control', () => {
    const view = mount(props(KEY, true))
    const run = view.container.querySelector('[data-secret]')!
    const reveal = view.button('显示密钥')
    expect(run.textContent).toBe(masked(KEY))
    expect(reveal.getAttribute('aria-pressed')).toBe('false')
    expect(reveal.querySelector('svg')).not.toBeNull()

    click(reveal)
    expect(run.textContent).toBe(KEY)
    const hide = view.button('隐藏密钥')
    expect(hide.getAttribute('aria-pressed')).toBe('true')

    click(hide)
    expect(run.textContent).toBe(masked(KEY))
  })

  it('starts masked again when a different credential reuses the same element', () => {
    const view = mount(props(KEY, true, en))
    click(view.button('Show secret'))
    view.rerender(props(OTHER, true, en))
    expect(view.container.querySelector('[data-secret]')!.textContent).toBe(masked(OTHER))
    view.rerender(props(KEY, true, en))
    expect(view.container.querySelector('[data-secret]')!.textContent).toBe(masked(KEY))
    expect(view.button('Show secret').getAttribute('aria-pressed')).toBe('false')
  })
})
