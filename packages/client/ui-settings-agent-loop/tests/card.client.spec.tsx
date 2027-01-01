// @vitest-environment jsdom
/** The agent-loop page as the Plugins page renders it: its one-liner and its one field. */

import { fireEvent, screen } from '@testing-library/dom'
import { flush } from 'solid-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSolidSelector, renderSolid } from '@deepseek-ai/dsh-client-test-runtime/src/solid.ts'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SettingsFieldState, SettingsFormShell } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { AgentLoopCard } from '../src/client/AgentLoopCard.solid.tsx'
import type { AgentLoopCardState } from '../src/client/agent-loop-card-controller.ts'
import { en } from '../src/client/locales.ts'

let unmount: (() => void) | undefined
function cleanup() {
  unmount?.()
  unmount = undefined
}
afterEach(cleanup)

const t = (key: keyof typeof en) => en[key]

const settled: SettingsFormShell = { available: true, writable: true, dirty: false, invalid: false, saving: false, failed: false }

function field(text: string, rest: Partial<SettingsFieldState> = {}): SettingsFieldState {
  return { text, overridden: false, invalid: false, ...rest }
}

function renderCard(state: Partial<AgentLoopCardState> = {}, view: 'summary' | 'page' = 'page') {
  const store = createSnapshotStore<AgentLoopCardState>({ ...settled, maxParallelToolCalls: field('10'), ...state })
  const actions = { edit: vi.fn(), resetField: vi.fn(), save: vi.fn(), discard: vi.fn() }
  const props = { ...actions, view, t, selectAgentLoopCard: bindSolidSelector(() => store) }
  unmount = renderSolid(AgentLoopCard, props).unmount
  return { ...actions, store }
}

describe('AgentLoopCard', () => {
  it('renders its one-liner alone in the summary view', () => {
    renderCard({}, 'summary')

    expect(document.body.textContent).toBe(en.description)
    expect(screen.queryByLabelText(en.maxParallel)).toBeNull()
  })

  it('stages and saves the only field it owns', () => {
    const actions = renderCard({ dirty: true })

    fireEvent.input(screen.getByLabelText(en.maxParallel), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: en.save }))

    expect(actions.edit).toHaveBeenCalledWith('maxParallelToolCalls', '2')
    expect(actions.save).toHaveBeenCalledOnce()
  })

  it('stages a reset for the field it owns', () => {
    const actions = renderCard({ maxParallelToolCalls: field('2', { overridden: true }) })

    fireEvent.click(screen.getByRole('button', { name: en.reset }))

    expect(actions.resetField).toHaveBeenCalledWith('maxParallelToolCalls')
  })

  it('says the plugin is not loaded while its namespace is unavailable, and disables the field while the document is read-only', () => {
    renderCard({ available: false })
    expect(screen.getByRole('status').textContent).toBe(en.unavailable)
    cleanup()

    renderCard({ writable: false })
    expect(screen.getByRole('status').textContent).toBe(en.readOnly)
    expect(screen.getByLabelText(en.maxParallel)).toHaveProperty('disabled', true)
  })

  it('keeps focus and updates validation when the controller publishes a draft', () => {
    const { store, discard } = renderCard()
    const input = screen.getByLabelText(en.maxParallel)
    input.focus()
    store.update((draft) => {
      draft.maxParallelToolCalls = field('later', { invalid: true })
      draft.invalid = true
      draft.dirty = true
    })
    flush()
    expect(document.activeElement).toBe(input)
    expect(input).toHaveProperty('value', 'later')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText(en.invalidNumber).id).toBe(input.getAttribute('aria-describedby'))
    expect(discard).not.toHaveBeenCalled()
  })
})
