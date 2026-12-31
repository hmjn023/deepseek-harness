// @vitest-environment jsdom
import { createSignal, flush } from 'solid-js'
import { render, type JSX } from '@solidjs/web'
import { fireEvent, screen } from '@testing-library/dom'
import { expect, it, onTestFinished, vi } from 'vitest'
import { SolidButton, SolidSwitch, SolidToast } from '../src/client/controls.solid.tsx'
import { SolidDiffBlock } from '../src/client/DiffBlock.solid.tsx'
import { SolidReadBlock } from '../src/client/ReadBlock.solid.tsx'
import { diffBlockLabels, readBlockLabels } from './labels.client.ts'

function mount(view: () => JSX.Element) {
  const host = document.body.appendChild(document.createElement('div'))
  const dispose = render(view, host)
  onTestFinished(() => { dispose(); host.remove() })
  flush()
  return host
}

it('keeps focus and reads the latest controlled switch state and handler', () => {
  const first = vi.fn()
  const next = vi.fn()
  const [changed, setChanged] = createSignal(false)
  mount(() => SolidSwitch({
    label: 'Enable', autoFocus: true, describedBy: 'description',
    get checked() { return changed() },
    get onChange() { return changed() ? next : first },
  }))
  const button = screen.getByRole('switch')
  expect(button.getAttribute('aria-describedby')).toBe('description')
  expect(document.activeElement).toBe(button)
  button.click()
  expect(first).toHaveBeenCalledExactlyOnceWith(true)
  expect(button.getAttribute('aria-checked')).toBe('false')
  setChanged(true)
  flush()
  button.click()
  expect(next).toHaveBeenCalledExactlyOnceWith(false)
  expect(document.activeElement).toBe(button)
})

it('forwards button attributes and disables actions without replacing the DOM node', () => {
  const [busy, setBusy] = createSignal(false)
  const click = vi.fn()
  mount(() => SolidButton({ children: 'Save', get disabled() { return busy() }, onClick: click, title: 'Store' }))
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Save' })
  expect(button.type).toBe('button')
  expect(button.title).toBe('Store')
  button.click()
  setBusy(true)
  flush()
  expect(button.disabled).toBe(true)
  button.click()
  expect(click).toHaveBeenCalledOnce()
})

it('positions the toast, follows its anchor and cancels its deadline on disposal', () => {
  vi.useFakeTimers()
  const done = vi.fn()
  const click = vi.fn()
  const host = document.body.appendChild(document.createElement('div'))
  const measure = vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 60, 30))
  const dispose = render(() => SolidToast({
    text: 'Warning', anchor: host, actions: [{ prefix: ' — ', label: 'Details', onClick: click }], onDone: done,
  }), host)
  try {
    flush()
    const banner = screen.getByRole('alert')
    expect(banner.style.left).toBe('40px')
    expect(banner.textContent).toBe('Warning — Details')
    screen.getByRole('button').click()
    expect(click).toHaveBeenCalledOnce()
    measure.mockReturnValue(new DOMRect(40, 20, 80, 30))
    window.dispatchEvent(new Event('resize'))
    expect(banner.style.left).toBe('80px')
  } finally {
    dispose()
    host.remove()
    vi.runAllTimers()
    vi.useRealTimers()
  }
  expect(done).not.toHaveBeenCalled()
  expect(screen.queryByRole('alert')).toBeNull()
  measure.mockClear()
  window.dispatchEvent(new Event('resize'))
  expect(measure).not.toHaveBeenCalled()
})

it('shows the current wrap action on hover and dismisses the portal on click', () => {
  const host = mount(() => SolidDiffBlock({ diffs: [{ path: 'notes.txt', oldText: null, newText: 'text' }], labels: diffBlockLabels }))
  const button = screen.getByRole('button', { name: diffBlockLabels.wrapLabel })
  fireEvent.pointerEnter(button)
  flush()
  expect(screen.getByRole('tooltip').textContent).toBe(diffBlockLabels.wrapLabel)
  button.click()
  flush()
  expect(screen.queryByRole('tooltip')).toBeNull()
  expect(host.querySelector('[data-diff]')?.getAttribute('data-code-wrap')).toBe('true')
  fireEvent.pointerEnter(button)
  flush()
  expect(screen.getByRole('tooltip').textContent).toBe(diffBlockLabels.unwrapLabel)
  fireEvent.keyDown(button, { key: 'Escape' })
  flush()
  expect(screen.queryByRole('tooltip')).toBeNull()
})

it('updates the gutter, heading and visible source when the read window moves', () => {
  const [offset, setOffset] = createSignal(1)
  const host = mount(() => SolidReadBlock({
    get lines() { return [{ number: offset(), text: 'visible' }] },
    get label() { return String(offset()) },
    labels: readBlockLabels, totalLines: 20000,
  }))
  const card = host.querySelector<HTMLElement>('[data-read]')!
  expect(card.style.getPropertyValue('--dsl-read-gutter')).toBe('3ch')
  setOffset(10000)
  flush()
  expect(card.style.getPropertyValue('--dsl-read-gutter')).toBe('5ch')
  expect(card.querySelector('[title]')?.getAttribute('title')).toBe('10000')
  expect(card.textContent).toContain('10000visible')
})
