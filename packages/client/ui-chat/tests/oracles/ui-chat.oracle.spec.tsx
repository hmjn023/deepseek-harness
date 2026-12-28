// @vitest-environment jsdom
import type { ComponentProps } from 'react'
import { Context } from '@deepseek-ai/cordis'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { en as common } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import type { ConversationNode, ConversationNodeDefinition, TurnLocation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId, LlmAttemptId } from '@deepseek-ai/dsh-llm/types'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as fc from 'fast-check'
import { afterEach, expect, it, vi } from 'vitest'
import { AssistantNodeView } from '../../src/client/chat/AssistantNodeView.tsx'
import { ChatView } from '../../src/client/chat/ChatView.tsx'
import { useDisclosure } from '../../src/client/chat/use-disclosure.ts'
import { useSearchableHidden } from '../../src/client/chat/searchable-hidden.ts'
import { presentationPolicyFor } from '../../src/client/presentation-policy.ts'
import type { UsePresentation } from '../../src/client/contract/slots.ts'
import { ContextInjectionRow } from '../../src/client/chat/ContextInjectionRow.tsx'
import { ChatViewport } from '../../src/client/chat/use-chat-viewport.ts'
import { ChatSnapshotBuilder } from '../../src/client/conversation-nodes/chat-snapshot-builder.ts'
import { ProcessState } from '../../src/client/conversation-nodes/process-groups.ts'
import { registerRequestPromptConversationNode } from '../../src/client/conversation-nodes/request-prompt.ts'
import { turnErrorDefinition } from '../../src/client/conversation-nodes/turn-error.ts'
import { registerTurnMaxTokensConversationNode, turnMaxTokensDefinition } from '../../src/client/conversation-nodes/turn-max-tokens.ts'
import { turnProcessDefinition } from '../../src/client/conversation-nodes/turn-process.ts'
import { NS, de, en, es, fr, ja, pt, ru, zh } from '../../src/client/locale.ts'
import { ToolCallTree } from '../../src/client/model/tool-call-tree.ts'

afterEach(cleanup)

type Step = 'start' | 'settle' | 'reset'
const law = 'A running subcall becomes one settled child in place. Replaying a new window clears previous children.'

function model(history: Step[]) {
  let children: string[] = []
  return history.map((step) => {
    if (step === 'reset') children = []
    if (step === 'start') children.push('running')
    if (step === 'settle') {
      const first = children.indexOf('running')
      if (first < 0) children.push('done')
      else children[first] = 'done'
    }
    return [...children]
  })
}

function drive(history: Step[], observe: (key: string, value: unknown) => void) {
  const tree = new ToolCallTree()
  const parentId = brandString<ToolCallId>('parent')
  const roots: ConversationNode[] = [{
    kind: 'tool-result', callId: parentId, subCalls: [], seq: 0, time: 0, name: 'run_code',
    args: PartialArguments.fromObject({}), call: null, callTime: null, content: [], isError: false,
  }]
  let pending: string[] = []
  expect(tree.projectNodes(roots)).toBe(roots)
  for (const [seq, step] of history.entries()) {
    if (step === 'reset') {
      tree.reset()
      pending = []
    } else {
      const subCallId = step === 'start' ? String(seq) : pending.shift() ?? String(seq)
      if (step === 'start') pending.push(subCallId)
      const data = { rootCallId: parentId, parentCallId: parentId, subCallId: brandString<ToolCallId>(subCallId), name: 'read', arguments: {} }
      if (step === 'start') tree.apply({ type: 'tool/ptc-dispatch-start', seq: SessionSeq(seq), time: seq, data })
      else tree.apply({ type: 'tool/ptc-dispatch', seq: SessionSeq(seq), time: seq, data: { ...data, isError: false, content: [] } })
    }
    const projected = tree.projectNodes(roots)
    expect(tree.projectNodes(roots)).toBe(projected)
    const parent = projected[0]
    if (parent?.kind !== 'tool-result') throw new Error('Missing parent')
    observe(String(seq), parent.subCalls.map(child => 'kind' in child ? 'done' : 'running'))
  }
}

oracleProperty<Step[], ReturnType<typeof model>>({
  id: 'chat-tool-projection', owns: ['packages/client/ui-chat/src/client/model/tool-call-tree.ts'],
  law: { statement: law, authority: 'packages/client/ui-chat/README.md', limits: 'One parent, unique call IDs and FIFO settlements.' },
  histories: {
    arbitrary: fc.array(fc.constantFrom<Step>('start', 'settle', 'reset'), { minLength: 1, maxLength: 10 }),
    runs: 32, fixedSeeds: [4391],
    fixed: [{ name: 'settlement invalidates the cache', history: ['start', 'start', 'settle', 'reset', 'settle'] }],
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

it('keeps every translated chat label present and readable', () => {
  expect(NS).toBe('chat')
  for (const dictionary of [en, es, de, fr, ja, pt, ru, zh]) {
    expect(Object.keys(dictionary).sort()).toEqual(Object.keys(zh).sort())
    expect(Object.entries(dictionary).filter(([key, value]) => key !== 'message.stepProcess.sharedPrefix' && value.length === 0)).toEqual([])
  }
})

it('starts with released input, then publishes only visible text and root order after an insert', () => {
  expect(new ChatViewport().historyInputHeld).toBe(false)
  const builder = new ChatSnapshotBuilder()
  const turn: TurnLocation = {
    turn: 1, status: 'open', steps: [], start: undefined, end: undefined,
    data: { get: () => undefined, source: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }) },
  }
  const timeline = { turnOrder: [1], turns: new Map([[1, turn]]) }
  expect(builder.empty.nodes.values()).toEqual([])
  const snapshot = builder.replace({ timeline, nodes: [] })
  expect(snapshot.nodes.turnDataSource(1, 'user').getSnapshot()).toEqual([])
  const state = new ProcessState()
  state.accept(builder.groupInput())
  const next = builder.apply({ timeline, upserts: [{
    target: 'chat', key: 'u', id: 'u', kind: 'user', anchorSeq: 1, visibility: 'visible',
    location: { kind: 'turn', turn }, groupTree: 'input',
    data: { kind: 'user', seq: 1, time: 1, source: null, content: [
      { type: 'text', text: ' Read  ' }, { type: 'image' }, { type: 'text', text: ' this' },
    ] },
  }] })
  state.accept(builder.groupInput())
  expect(state.output()?.entries).toEqual([{ kind: 'node', key: 'u' }])
  expect(next.navigation.items()).toMatchObject([{ prompt: 'Read this' }])
})

it('registers the max-token notice and delegates system prompt inspection to its owner', () => {
  const definitions: ConversationNodeDefinition[] = []
  const inspectSystemPrompt = vi.fn(() => ({ introduced: undefined }))
  const ctx = Object.defineProperty(new Context(), 'uiConversation', { value: {
    events: { register: (definition: ConversationNodeDefinition) => definitions.push(definition) }, inspectSystemPrompt,
  } })
  registerTurnMaxTokensConversationNode(ctx)
  registerRequestPromptConversationNode(ctx)
  expect(definitions).toContain(turnMaxTokensDefinition)
  const system = definitions.find(d => d.kind === 'system-message')
  const event = { type: 'system/message', seq: SessionSeq(1), time: 1 } as SessionEvent
  const start = { event, role: 'start', location: { kind: 'session' } } as const
  system?.start({ key: 's', id: 's', kind: 'system-message', start, matches: [start], current: new Map(), state: undefined },
    start, { previous: () => undefined })
  expect(inspectSystemPrompt).toHaveBeenCalledWith(undefined, event)
})

it('binds a terminal failure to the final step, ignoring blank assistant blocks as process evidence', () => {
  const data = { get: () => undefined, source: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }) }
  const event: SessionEvent<'turn/start'> = { type: 'turn/start', data: { turn: 1 }, seq: SessionSeq(0), time: 0 }
  const turn: TurnLocation = { turn: 1, start: event, end: undefined, status: 'open', data,
    steps: [1, 2, 3].map(step => ({ step, turn: 1, start: undefined, end: undefined, status: 'unknown', data })),
  }
  const start = { event, location: { kind: 'turn', turn }, role: 'start' } as const
  const context = { key: '1', id: '1', kind: 'turn-error', start, matches: [start], current: new Map() }
  expect(turnErrorDefinition.buildViewNode?.({
    ...context, state: { turn: 1, failure: { seq: 5, time: 5, message: 'failure' } },
  })).toMatchObject({ data: { step: 3 } })
  const process = { ...context, kind: 'turn-process' }
  const state = turnProcessDefinition.start({ ...process, state: undefined }, start, { previous: () => undefined })
  expect(turnProcessDefinition.update({ ...process, state }, {
    role: 'update', location: start.location,
    event: { type: 'assistant/live-chunk', seq: 1, time: 1, data: {
      turn: 1, step: 1, attemptId: brandString<LlmAttemptId>('attempt'),
      chunk: { type: 'block-end', index: 0, block: { type: 'text', text: '   ' } },
    } },
  })).toBe(state)
})

it('shows a removal-only count and renders opaque string fields without JSON quotes', () => {
  const props = { producer: { role: 'inject' as const, label: 'tool-registry' }, form: null, t: makeTranslate(en, common) }
  const view = render(<ContextInjectionRow {...props} source={{ kind: 'tool-registry' }}
    content={[{ type: 'tool-removal', toolName: 'a' }, { type: 'tool-removal', toolName: 'b' }]} />)
  expect(screen.getByText('2 removed')).toBeTruthy()
  view.unmount()
  render(<ContextInjectionRow {...props} source={{ kind: 'skill-invocation', name: 'catalog' }}
    content={[{ type: 'text', text: 'context' }]} />)
  fireEvent.click(screen.getByRole('button'))
  expect(screen.getByText('catalog')).toBeTruthy()
})

it('updates root entries when only session-level rows are inserted', () => {
  const builder = new ChatSnapshotBuilder()
  const state = new ProcessState()
  const timeline = { turnOrder: [], turns: new Map() }
  builder.replace({ nodes: [], timeline })
  state.accept(builder.groupInput())
  builder.apply({ timeline, upserts: [{
    target: 'chat', key: 'notice', id: 'notice', kind: 'user', anchorSeq: 9, visibility: 'visible',
    location: { kind: 'session' }, groupTree: 'input',
    data: { kind: 'user', seq: 9, time: 9, source: null, content: [{ type: 'text', text: 'input' }] },
  }] })
  state.accept(builder.groupInput())
  expect(state.output()?.entries).toEqual([{ kind: 'node', key: 'notice' }])
})

it('notifies a retained node when its turn acquires a process control', () => {
  const builder = new ChatSnapshotBuilder()
  const turn: TurnLocation = {
    turn: 1, status: 'open', steps: [], start: undefined, end: undefined,
    data: { get: () => undefined, source: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }) },
  }
  const timeline = { turnOrder: [1], turns: new Map([[1, turn]]) }
  const location = { kind: 'turn' as const, turn }
  const snapshot = builder.replace({ timeline, nodes: [{
    target: 'chat', key: 'reply', id: 'reply', kind: 'assistant-step', anchorSeq: 2, visibility: 'visible', location,
    data: { status: 'running', turn: 1, step: 1, time: 2, blocks: [{ kind: 'text', text: 'answer' }] },
  }] })
  builder.publish()
  const process = snapshot.nodes.processSource('reply')
  const listener = vi.fn()
  const unsubscribe = process.subscribe(listener)
  expect(process.getSnapshot()).toBeUndefined()
  builder.apply({ timeline, upserts: [{
    target: 'chat', key: 'control', id: 'control', kind: 'turn-process', anchorSeq: 1, visibility: 'visible', location,
    data: { turn: 1, processStartSeq: 2, controlAnchorSeq: 2, answerAnchorSeq: null, answerStep: null,
      inlineReasoning: false, messageCount: 0, toolCallCount: 0, subagentCount: 0 },
  }] })
  expect(listener).not.toHaveBeenCalled()
  builder.publish()
  expect(listener).toHaveBeenCalledOnce()
  expect(process.getSnapshot()?.spec.controlAnchorSeq).toBe(2)
  unsubscribe()
})

const usePresentation: UsePresentation = read => read(presentationPolicyFor('standard', 'next-input', 'all'))
const t = makeTranslate(en, common)

it('leaves the dedicated reasoning group under its own disclosure when all replies stay visible', () => {
  const props = {
    node: {
      kind: 'assistant-step', key: 'reply', id: 'r', anchorSeq: 1, location: { kind: 'session' },
      data: { status: 'running', turn: 1, step: 1, blocks: [{ kind: 'reasoning', text: 'Thinking' }] },
    },
    turnProcess: { foldable: true, open: false, setOpen: vi.fn() },
    useTurnData: () => undefined, useContextMenu: () => ({ getTriggerProps: vi.fn() }),
    useDisclosure, usePresentation, useGroupAction: useSearchableHidden, t, renderSlot: () => null,
  } as ComponentProps<typeof AssistantNodeView>
  const view = render(<AssistantNodeView {...props} groupPart="reasoning" />)
  expect(view.container.querySelector('[data-variant="think"]')).toBeTruthy()
  expect(view.container.querySelector('[data-turn-process-inline]')).toBeNull()
  view.rerender(<AssistantNodeView {...props} />)
  expect(view.container.querySelector('[data-turn-process-inline]')).toBeTruthy()
})

// Geometry is independent of the presentation timer. Keep the viewport ready
// so a transition cannot be hidden by an unmeasured jsdom scroll container.
vi.mock('../../src/client/chat/use-chat-scroll.ts', () => ({
  useChatScroll: () => ({ initialized: true, followingTail: true, listRef: { current: null }, columnRef: { current: null } }),
}))

it('keeps deferred fold motion available for 800 ms after a running turn settles', () => {
  vi.useFakeTimers()
  try {
    const chat = new ChatSnapshotBuilder().empty
    const conversation = { views: { grouped: () => undefined } }
    const session = { running: true, pendingSubmissions: [], openState: 'open', cwd: '/tmp' }
    const props = {
      t, usePresentation, renderSlot: () => null, useProjection: () => undefined, useInteractionIds: () => [],
      useContextMenu: () => ({ getTriggerProps: vi.fn() }),
      useChat: <T,>(read: (value: typeof chat) => T) => read(chat),
      useConversation: <T,>(read: (value: typeof conversation) => T) => read(conversation),
      useSession: <T,>(read: (value: typeof session) => T) => read(session),
    } as ComponentProps<typeof ChatView>
    const view = render(<ChatView {...props} />)
    const flow = view.container.querySelector('[data-chat-flow]')!
    expect(flow.hasAttribute('data-chat-motion')).toBe(true)
    session.running = false
    view.rerender(<ChatView {...props} />)
    act(() => { vi.advanceTimersByTime(799) })
    expect(flow.hasAttribute('data-chat-motion')).toBe(true)
    act(() => { vi.advanceTimersByTime(1) })
    expect(flow.hasAttribute('data-chat-motion')).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})
