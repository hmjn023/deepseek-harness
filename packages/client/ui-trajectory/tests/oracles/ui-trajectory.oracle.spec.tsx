// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId, UserMessage } from '@deepseek-ai/dsh-llm/types'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { ConversationNodeDefinition, ConversationPreviousContext, ConversationStartMatch } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as fc from 'fast-check'
import { afterEach, expect, it, vi } from 'vitest'
import { appendTrajectoryPartialLayout, deriveTrajectoryLayout } from '../../src/client/layout.ts'
import { de, en, es, fr, ja, pt, ru, zh } from '../../src/client/locales.ts'
import { registerTrajectoryMessageDefinitions } from '../../src/client/trajectory-message-definitions.ts'
import { TrajectoryView } from '../../src/client/TrajectoryView.tsx'
import { EMPTY_TRAJECTORY_SNAPSHOT } from '../../src/client/trajectory-snapshot-builder.ts'
import { TrajectoryCell } from '../../src/client/TrajectoryCell.tsx'
import { TrajectoryTable } from '../../src/client/TrajectoryTable.tsx'
import { TrajectoryTimeline } from '../../src/client/TrajectoryTimeline.tsx'
import { t } from '../locale.client.ts'

afterEach(cleanup)

type Step = 'insert' | 'claim' | 'cancel' | 'return' | 'next-turn'
const law = 'Only the latest claimed steering batch marks a user message as steering. Return revokes that mark.'

function model(history: Step[]) {
  let current = 'absent'
  return history.map((step) => {
    if ((step === 'insert' && current === 'absent') || (step === 'return' && current === 'claimed')) current = 'pending'
    if (step === 'claim' && current === 'pending') current = 'claimed'
    if (step === 'cancel' && current === 'pending') current = 'absent'
    return current === 'claimed' ? 'steering' : 'user'
  })
}

const definitions: ConversationNodeDefinition[] = []
const events = { register: (definition: ConversationNodeDefinition) => definitions.push(definition) }
registerTrajectoryMessageDefinitions(Object.defineProperty(new Context(), 'uiConversation', { value: { events } }))
const inbox = definitions.find(d => d.kind === 'trajectory-inbox-next-step')!
const message = definitions.find(d => d.kind === 'trajectory-input-message')!

function drive(history: Step[], observe: (key: string, value: unknown) => void) {
  let previous: ConversationPreviousContext | undefined
  const reader = { previous: <State,>(kind: string) => {
    if (kind === inbox.kind) return previous as ConversationPreviousContext<State> | undefined
    return undefined
  } }
  function begin(definition: ConversationNodeDefinition, event: SessionEvent) {
    const start: ConversationStartMatch = { event, role: 'start', location: { kind: 'session' } }
    const id = String(event.seq)
    const data = { key: definition.kind + id, id, kind: definition.kind, matches: [start] }
    const state = definition.start({ ...data, start, current: new Map(), state: undefined }, start, reader)
    if (!state || typeof state !== 'object') throw new Error('Expected an object from ' + definition.kind)
    return { ...data, startSeq: event.seq, state }
  }
  const user: UserMessage = { id: brandString<MessageId>('a'), role: 'user', source: { kind: 'user' }, content: [] }
  let pending = false
  let claimed = false
  for (const [seq, step] of history.entries()) {
    const inserting: boolean = (step === 'insert' && !pending && !claimed) || (step === 'return' && claimed)
    const removing = (step === 'claim' || step === 'cancel') && pending
    if (inserting || removing || step === 'next-turn') {
      const event: SessionEvent<'agent/inbox/spliced'> = { type: 'agent/inbox/spliced', seq: SessionSeq(seq * 2), time: seq, data: {
        target: step === 'next-turn' ? 'next-turn' : 'next-step',
        start: 0, inserted: removing ? [] : [user], removedCount: Number(removing),
        ...step === 'cancel' ? { outcome: 'canceled' } : {},
      } }
      if (inbox.match(event)) previous = begin(inbox, event)
      if (step !== 'next-turn') {
        pending = inserting
        claimed = step === 'claim'
      }
    }
    const node = begin(message, { type: 'user/message', seq: SessionSeq(seq * 2 + 1), time: seq, surfaceOp: 'append', data: user })
    expect(node.state).toHaveProperty('kind')
    observe(String(seq), (node.state as { kind: string }).kind)
  }
}

oracleProperty<Step[], ReturnType<typeof model>>({
  id: 'trajectory-steering', owns: ['packages/client/ui-trajectory/src/client/trajectory-message-definitions.ts'],
  law: { statement: law, authority: 'packages/client/ui-trajectory/README.md', limits: 'One message ID, one steering slot and interleaved turn events.' },
  histories: {
    arbitrary: fc.array(fc.constantFrom<Step>('insert', 'claim', 'cancel', 'return', 'next-turn'), { minLength: 1, maxLength: 10 }),
    runs: 36, fixedSeeds: [2299],
    fixed: [{ name: 'other target leaves the current claim intact', history: ['insert', 'claim', 'next-turn', 'return', 'cancel'] }],
  },
  model, driver: drive,
  check: (_, trace, expected) => {
    for (const [i, state] of expected.entries()) {
      const mismatch = differs(String(i), law, trace[i]?.value, state)
      if (mismatch) return mismatch
    }
    return pass
  },
})

it('keeps every translated trajectory label present and readable', () => {
  for (const dictionary of [en, es, de, fr, ja, pt, ru, zh]) {
    expect(Object.keys(dictionary).sort()).toEqual(Object.keys(zh).sort())
    expect(Object.entries(dictionary).filter(([, value]) => !value.trim())).toEqual([])
  }
})

const partial = { turn: 4, step: 2, blocks: [{ kind: 'text' as const, text: 'stream' }],
  timing: { stepStartTime: 3000, firstTokenTime: 3100 } }

it('appends a new streaming step in the same turn and binds prompt updates to the active partial', () => {
  const base = deriveTrajectoryLayout({
    nodes: [{ kind: 'assistant', seq: 1, time: 1000, turn: 4, step: 1, blocks: [{ kind: 'text', text: 'done' }] }],
    partial: null, runningCalls: [],
  }, t)
  const streamed = appendTrajectoryPartialLayout(base, partial, 1, t)
  expect(streamed[0]?.groups.map(group => group.title)).toEqual(['Step 1', 'Step 2'])
  expect(base[0]?.groups).toHaveLength(1)
  const updates = deriveTrajectoryLayout({
    nodes: [], runningCalls: [], partial,
    systemPrompts: [{ seq: 2, time: 2000, turn: 4, step: 2, text: 'Changed', update: true }],
  }, t)
  expect(updates.map(turn => turn.turn)).toEqual([4])
})

it('does not invent reasoning for a running compaction', () => {
  const turns = deriveTrajectoryLayout({
    nodes: [], partial: null, runningCalls: [],
    requests: [{ purpose: 'compaction', turn: null, step: 0, status: 'running', startSeq: 1, startedAt: 10, completedAt: null }],
  }, t)
  const cell = turns[0]?.groups[0]?.cells[0]
  expect(cell?.kind).toBe('compacted')
  expect(cell).not.toHaveProperty('thinkingDetail')
})

const table = {
  t, renderSlot: () => null, loadImage: async () => 'blob:test',
  collapsedTurns: new Set<number>(), onToggleTurn: vi.fn(),
  collapsedTools: new Set<string>(), onToggleTool: vi.fn(),
  collapsedAssistants: new Set<string>(), onToggleAssistant: vi.fn(),
}
const assistant = { index: 2, kind: 'message' as const, text: 'answer', timeSeconds: 1, startedAt: 1000 }
const turns = [{ turn: 1, groups: [{ title: 'Step 1', cells: [
  { index: 1, kind: 'system' as const, text: 'Initial System Prompt', systemPromptDetail: 'Instructions', timeSeconds: 0 },
  assistant,
] }] }]

it('retains the first content record next to a folded prompt and marks only the last row', () => {
  const { container } = render(<TrajectoryTable {...table} turns={turns} collapsedTurns={new Set([1])} />)
  expect(screen.getByText('answer')).toBeTruthy()
  expect(container.querySelectorAll('[data-turn-end]')).toHaveLength(1)
  fireEvent.click(screen.getByRole('row', { name: /SYSTEM/ }))
  expect(screen.getAllByText('SYSTEM')).toHaveLength(2)
})

it('opens the recorded options directly from the request overview', () => {
  render(<TrajectoryTable {...table} turns={turns} requestNumbers={[{
    group: 'Step 1', turn: 1, step: 1, number: 1, requestConfig: { provider: 'p', model: 'm' },
  }]} />)
  fireEvent.click(screen.getByRole('button', { name: 'Request #1' }))
  fireEvent.click(screen.getByRole('button', { name: 'Options' }))
  expect(screen.getByRole('tab', { name: 'Options' }).getAttribute('aria-selected')).toBe('true')
  const options = screen.getByRole('tree', { name: 'Request options JSON' })
  expect(options.textContent).toContain('provider')
  expect(options.textContent).toContain('model')
})

it('preserves the cell class and distinguishes time spans from sequence spans', () => {
  const cell = render(<TrajectoryCell {...assistant} t={t} className="accent" selected />)
  expect(cell.container.querySelector('[data-selected]')?.classList.contains('accent')).toBe(true)
  const props = { turns, t, range: null, onRangeChange: vi.fn() }
  const timeline = render(<TrajectoryTimeline {...props} mode="time" />)
  expect(timeline.container.querySelector('[data-equal-duration]')).toBeTruthy()
  timeline.rerender(<TrajectoryTimeline {...props} mode="sequence" />)
  expect(timeline.container.querySelector('[data-equal-duration]')).toBeNull()
})

it('keeps the raw block position and type for recorded tool calls', () => {
  const cell = { ...assistant, sourceBlocks: [{ type: 'tool-call', content: '{}', callId: 'tool', toolName: 'read' }] }
  render(<TrajectoryTable {...table} turns={[{ turn: 1, groups: [{ title: 'Step 1', cells: [cell] }] }]} />)
  fireEvent.click(screen.getByRole('row', { name: /ASSISTANT/ }))
  fireEvent.click(screen.getByRole('tab', { name: 'Raw' }))
  expect(screen.getByText('Block #1 tool-call')).toBeTruthy()
})

it('ignores a pointer release when no details resize is active', () => {
  render(<TrajectoryTable {...table} turns={turns} />)
  fireEvent.click(screen.getByRole('row', { name: /SYSTEM/ }))
  const handle = screen.getByRole('separator', { name: 'Resize event details' })
  const releasePointerCapture = vi.fn()
  Object.defineProperty(handle, 'releasePointerCapture', { value: releasePointerCapture })
  const event = new Event('pointerup', { bubbles: true })
  Object.defineProperty(event, 'pointerId', { value: 8 })
  fireEvent(handle, event)
  expect(releasePointerCapture).not.toHaveBeenCalled()
})

it('shows the first virtual slice before any browser measurement', () => {
  const cells = Array.from({ length: 100 }, (_, index) => ({
    ...assistant, index: index + 1, text: `answer-${index}`,
  }))
  const history = [{ turn: 1, groups: [{ title: 'Step 1', cells }] }]
  const html = renderToStaticMarkup(<TrajectoryTable {...table} turns={history} hasOlderRecords />)
  const visible = html.match(/data-virtual-position=/g) ?? []
  // A full initial viewport must render in addition to the 12 overscan rows.
  expect(visible.length).toBeGreaterThan(13)
  expect(visible.length).toBeLessThan(cells.length)
})

it('does not claim that a plain answer without calls has been folded', () => {
  const snapshot = {
    ...EMPTY_TRAJECTORY_SNAPSHOT,
    eventNodes: [{ kind: 'assistant' as const, seq: 1, turn: 1, step: 1, time: 1,
      blocks: [{ kind: 'text' as const, text: 'plain answer' }] }],
  }
  const session = { openState: 'open', loadingOlder: false, hasMore: false }
  // Only the selectors consumed by this isolated view are mounted.
  const props = {
    t, renderSlot: table.renderSlot, loadImage: table.loadImage,
    useSession: <T,>(read: (value: typeof session) => T) => read(session),
    useTrajectory: <T,>(read: (value: typeof snapshot) => T) => read(snapshot),
    useDuration: <T,>(read: (value: boolean) => T) => read(false),
    setActualDuration: vi.fn(), loadOlder: async () => false,
  } as ComponentProps<typeof TrajectoryView>
  render(<TrajectoryView {...props} />)
  expect(screen.getByText('plain answer')).toBeTruthy()
  const toggle = screen.getByRole('button', { name: 'Collapse calls' })
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
})
