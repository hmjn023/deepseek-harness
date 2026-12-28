import { differs, oracleProperty, pass } from '@tanstack/oracles'
import * as fc from 'fast-check'
import { expect, it } from 'vitest'
import { adoptSessionEvent } from '../../src/index.ts'
import { KNOWN_SESSION_EVENT_TYPES } from '../../src/known-event-types.ts'
import { TOOL_NOT_STARTED } from '../../src/repair.ts'
import { decodeSeqRanges } from '../../src/seq-ranges.ts'
import { deriveEventMessage, isAppendSurfaceEvent, validateSurfaceMetadata } from '../../src/surface.ts'
import { SESSION_FORMAT_VERSION, SessionId, SessionLogOffset, SessionSeq, type SessionEvent } from '../../src/types.ts'
import { acceptSeedEvents, checkSessionLog, needsInheritedSeedMarker, validateRestoredSessionHeader, validateSeedEvent } from '../../src/validation.ts'

const id = SessionId('history')
const header = { id, version: SESSION_FORMAT_VERSION, createdAt: 0, isSeeded: true } as const

// Decoded storage records can be malformed at this boundary.
function event(type: string, data: unknown, seq = 0, extra: Record<string, unknown> = {}): SessionEvent {
  return { type, data, seq, time: 0, ...extra } as SessionEvent
}

type History = { marks: boolean[]; cut: number; mode: 'snapshot' | 'detached' }
const law = 'A fresh fork inherits the whole log or ends its inherited prefix at the final tagged marker.'

function model({ marks, cut, mode }: History) {
  if (cut > marks.length) return 'rejected'
  if (cut === marks.length) return 'needs marker'
  const finalMarker = marks.lastIndexOf(true)
  if (cut === finalMarker) return 'marked'
  if (mode === 'detached' && !marks[cut]) return 'needs marker'
  return 'rejected'
}

oracleProperty<History, ReturnType<typeof model>>({
  id: 'session-inherited-cut',
  owns: ['packages/core/session/src/validation.ts'],
  law: {
    statement: law,
    authority: 'packages/core/session/README.md#validate-events-headers-and-seeds',
    limits: 'Seeded headers with explicit offsets. Untagged durable cuts can be restored.',
  },
  histories: {
    arbitrary: fc.record({
      marks: fc.array(fc.boolean(), { maxLength: 6 }),
      cut: fc.integer({ min: 0, max: 7 }),
      mode: fc.constantFrom('snapshot' as const, 'detached' as const),
    }),
    runs: 48, fixedSeeds: [1701],
    fixed: [
      { name: 'ancestor tag followed by a new marker', history: { marks: [true, true], cut: 1, mode: 'snapshot' } },
      { name: 'stale cut', history: { marks: [true, true], cut: 0, mode: 'detached' } },
      { name: 'untagged seed boundary', history: { marks: [false], cut: 0, mode: 'snapshot' } },
      { name: 'copy through the end', history: { marks: [true], cut: 1, mode: 'snapshot' } },
    ],
  },
  model,
  driver: ({ marks, cut, mode }, observe) => {
    const seed = marks.map((tag, seq) => event('session/end-seed', tag ? { inherited: true } : {}, seq))
    try {
      const log = checkSessionLog(id, { ...header }, seed, SessionLogOffset(cut), mode)
      observe('cut', needsInheritedSeedMarker(log.header, log.events, log.inheritedEventCount) ? 'needs marker' : 'marked')
    } catch (error) {
      if (!(error instanceof Error) || !/inherited|prefix/.test(error.message)) throw error
      observe('cut', 'rejected')
    }
  },
  check: (_, trace, expected) => differs('cut', law, trace[0]?.value, expected) ?? pass,
})

it('rejects malformed headers and keeps only the detached contiguous prefix', () => {
  expect(() => validateRestoredSessionHeader(id, null)).toThrow(/plain JSON record/)
  expect(() => validateRestoredSessionHeader(id, { ...header, agentPreset: 1 })).toThrow(/agentPreset/)
  expect(() => validateRestoredSessionHeader(id, { ...header, delegationDepth: -1 })).toThrow(/delegationDepth/)
  expect(() => checkSessionLog(id, { ...header, isSeeded: false }, [], SessionLogOffset(1), 'snapshot')).toThrow(/unseeded/)
  const first = event('session/end-seed', {})
  const log: SessionEvent[] = []
  expect(() => acceptSeedEvents([first, event('session/end-seed', {}, 2)], 'snapshot', log)).toThrow(/contiguous/)
  expect(log).toEqual([first])
  expect(log[0]).not.toBe(first)
  expect(Object.isFrozen(log[0]?.data)).toBe(true)
  expect(() => validateSeedEvent(event('session/end-seed', {}, 0, { time: 0.5 }), 0, 'snapshot')).toThrow(/envelope/)
})

function seed(type: string, data: unknown) {
  return validateSeedEvent(event(type, data), 0, 'snapshot')
}

it('admits provider requests and requires adapter defaults to name actual config fields', () => {
  const config = { provider: 'p', model: 'm', maxTokens: 1 }
  const request = (reason: string, adapterDefaults: unknown) =>
    seed('request/header', { header: { config, adapterDefaults }, reason })
  for (const reason of ['initial', 'resume', 'change', 'series']) {
    expect(request(reason, { maxTokens: true }).type).toBe('request/header')
  }
  expect(() => seed('request/header', { header: { config: { model: 'm' } }, reason: 'initial' })).toThrow(/lacks provider/)
  expect(() => request('retry', { maxTokens: true })).toThrow(/invalid reason/)
  for (const defaults of [null, [], { reasoningEffort: true }, { unknown: true }, { maxTokens: false }]) {
    expect(() => request('initial', defaults)).toThrow(/invalid adapterDefaults/)
  }
})

it('checks settlement coordinates, message identity and ownership at the boundary', () => {
  const settlement = { turn: 0, step: 0, stream: [] }
  expect(seed('assistant/attempt', settlement).data).toEqual(settlement)
  for (const bad of [{ turn: 0.5 }, { turn: -1 }, { step: -1 }, { stream: null }]) {
    expect(() => seed('assistant/attempt', { ...settlement, ...bad })).toThrow(/settlement fields/)
  }
  const message = { id: 'reply', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm' },
    content: [{ type: 'text', text: 'ok' }] }
  for (const bad of [null, { ...message, id: '' }]) {
    expect(() => seed('assistant/message', { ...settlement, message: bad })).toThrow(/seed assistant\/message at index 0 lacks/)
  }
  expect(() => seed('assistant/message', { ...settlement, message: { ...message, source: {} } })).toThrow(/invalid source/)
  const reply = adoptSessionEvent(event('assistant/message', { ...settlement, message }, 0, { surfaceOp: 'append' }))
  expect(Object.isFrozen(message.content)).toBe(true)
  expect(deriveEventMessage(reply)).toBe(message)
  const projected = deriveEventMessage(event('assistant/message', { message: { ...message, id: 'projected' } }))
  if (!projected) throw new Error('Missing projected message')
  expect(deriveEventMessage(reply, new Map([[reply.seq, projected]]))).toBe(projected)
  expect(() => seed('user/message', { ...message, role: 'developer' })).toThrow(/developer role/)
  const tool = { id: 'result', role: 'tool', source: { kind: 'tool', callId: 'c' }, toolCallId: 'c', content: [] }
  adoptSessionEvent(event('tool/result', { message: tool }, 1, { surfaceOp: 'append' }))
  expect(Object.isFrozen(tool.content)).toBe(true)
  expect(() => seed('tool/result', { error: {}, message: { isError: false } })).toThrow(/error requires message.isError/)
})

it('checks active and retired system sections, including notice attribution', () => {
  const system = (sections: unknown[], content: unknown[]) => seed('system/message', {
    message: { id: 'system', role: 'system', source: { kind: 'system-prompt', sections }, content },
  })
  const content = [{ type: 'text', text: 'policy' }]
  const active = { name: 'rule', state: 'active', order: 0, contentIndex: 0 }
  const retired = { name: 'rule', state: 'retired' }
  expect(system([active], content).type).toBe('system/message')
  expect(system([{ ...retired, noticeIndex: [0] }], content).type).toBe('system/message')
  expect(() => system([active], [{ type: 'text', text: null }])).toThrow(/section attribution/)
  expect(() => system([{ ...retired, contentIndex: 0 }], content)).toThrow(/section attribution/)
  expect(() => system([{ ...retired, noticeIndex: [1] }], content)).toThrow(/section attribution/)
})

it('distinguishes append from replacement and rejects forward references', () => {
  const replace = (endSeq: number) => event('user/message', {}, 1, {
    surfaceOp: { op: 'replace', startSeq: 0, endSeq }, sourceEventSeqs: [0],
  })
  const unknown = event('future/opaque', {}, 1, { ignorable: true, sourceEventSeqs: 'opaque' })
  expect(validateSurfaceMetadata(unknown)).toBeUndefined()
  const self = event('user/message', {}, 1, { surfaceOp: 'append', sourceEventSeqs: [1] })
  expect(() => validateSurfaceMetadata(self)).toThrow(/sourceEventSeqs must reference earlier/)
  expect(isAppendSurfaceEvent(replace(0))).toBe(false)
  expect(validateSurfaceMetadata(replace(0))).toMatchObject({ op: 'replace' })
  expect(() => validateSurfaceMetadata(replace(1))).toThrow(/earlier events/)
})

it('keeps wire identifiers and admits inclusive singleton ranges', () => {
  for (const type of ['job/settled', 'session-log-deepseek/delivery-accepted', 'turn/end']) {
    expect(KNOWN_SESSION_EVENT_TYPES.has(type)).toBe(true)
  }
  expect(TOOL_NOT_STARTED).toBe('TOOL_NOT_STARTED')
  expect(decodeSeqRanges([[4, 4]])).toEqual([4])
  for (const seq of [-0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => SessionSeq(seq)).toThrow(TypeError)
})
