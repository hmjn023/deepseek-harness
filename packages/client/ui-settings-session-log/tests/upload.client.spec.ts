// @vitest-environment jsdom
/** The switch follows accepted Host state, including refused and delayed saves. */
import { expect, it, onTestFinished, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/dom'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime/src/translate.ts'
import { UploadRow } from '../src/client/UploadRow.solid.tsx'
import { UploadToast } from '../src/client/UploadToast.solid.tsx'
import { renderSolid } from '@deepseek-ai/dsh-client-test-runtime/src/solid.ts'
import { flush } from 'solid-js'
import { fixture } from './fixture.client.ts'
import { en, zh } from '../src/client/locales.ts'

function mount(view: typeof UploadRow | typeof UploadToast, props: ReturnType<typeof fixture>['props']) {
  const row = renderSolid<typeof props>(view, props)
  onTestFinished(row.unmount)
  return row
}

it('shows a saved preference and keeps its notice after the row unmounts', async () => {
  const { props, set } = fixture()
  const row = mount(UploadRow, props)
  mount(UploadToast, props)
  fireEvent.click(screen.getByRole('switch', { name: en.title }))
  await waitFor(() => { expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false') })
  expect(set).toHaveBeenCalledWith('enabled', false)
  row.unmount()
  expect(screen.getByText(en.saved)).toBeTruthy()
})

it.each(['refused', 'rejected'] as const)('retains accepted state after a %s write', async (failure) => {
  const { props, set } = fixture()
  if (failure === 'refused') set.mockResolvedValue(false)
  else set.mockRejectedValue(new Error('Disconnected'))
  mount(UploadRow, props)
  mount(UploadToast, props)
  fireEvent.click(screen.getByRole('switch'))
  await screen.findByText(en.failed)
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
})

it('disables input until a pending write settles', async () => {
  const { props, set, preference } = fixture()
  const pending = Promise.withResolvers<boolean>()
  set.mockReturnValue(pending.promise)
  mount(UploadRow, props)
  fireEvent.click(screen.getByRole('switch'))
  flush()
  expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(true)
  await preference.setEnabled(true)
  expect(set).toHaveBeenCalledTimes(1)
  pending.resolve(false)
  await waitFor(() => { expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(false) })
})

it('shows the Chinese label and cannot edit read-only settings', async () => {
  const { props, set } = fixture(false)
  const { container } = mount(UploadRow, { ...props, t: makeTranslate(zh) })
  await expect(container.textContent + '\n').toMatchFileSnapshot('./expected/upload-row.zh.txt')
  expect(screen.getByRole('switch', { name: zh.title }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByRole('switch'))
  expect(set).not.toHaveBeenCalled()
})

it('forwards locale and actions without remounting the focused switch', () => {
  const { props, set } = fixture()
  const row = mount(UploadRow, props)
  const button = screen.getByRole('switch', { name: en.title })
  button.focus()
  const setEnabled = vi.fn(async () => {})
  row.rerender({ ...props, t: makeTranslate(zh), setEnabled })
  flush()
  expect(screen.getByRole('switch', { name: zh.title })).toBe(button)
  expect(document.activeElement).toBe(button)
  fireEvent.click(button)
  expect(setEnabled).toHaveBeenCalledWith(false)
  expect(set).not.toHaveBeenCalled()
})

it('restarts the deadline on a new save and ignores late dismissal of the previous result', async () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const { props, preference } = fixture()
  const view = mount(UploadToast, props)
  await props.setEnabled(false)
  flush()
  expect(screen.getByRole('alert').textContent).toBe(en.saved)
  vi.advanceTimersByTime(2000)
  view.rerender({ ...props, t: makeTranslate(zh) })
  expect(screen.getByRole('alert').textContent).toBe(zh.saved)
  await props.setEnabled(true)
  flush()
  props.dismiss(1)
  vi.advanceTimersByTime(3999)
  flush()
  expect(preference.state.getSnapshot().notice).toBe('saved')
  vi.advanceTimersByTime(1)
  flush()
  expect(screen.queryByRole('alert')).toBeNull()
})
