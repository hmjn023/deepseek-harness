import { Context } from '@deepseek-ai/cordis'
import { checkpointRowsOf, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionLogOffset, SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import * as fc from 'fast-check'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { meta, oneTurnLog } from '../../../session-persistence/tests/contract.ts'
import { persistenceFixture } from '../../../session-persistence-sqlite/tests/fixtures/persistence.ts'

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    oracleTimeline: string[]
  }
}

const key = 'oracleTimeline'
const header = meta('session-oracle')
const schema = z.array(z.string())

async function register(ctx: Context, applied: number[]) {
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.sessionProjections.register({
    key, stateVersion: 1, stateSchema: schema, init: (): string[] => [],
    apply(state: string[], event: SessionEvent) {
      applied.push(event.seq)
      return [...state, event.type]
    },
    wire: { viewSchema: schema, view: (state: string[]) => state },
  })
}

type History = { turns: boolean[]; cut: number; offset: number; length: number; chat: boolean }
function eventsFor(history: History): SessionEvent[] {
  if (history.chat) return oneTurnLog()
  const events: SessionEvent[] = []
  for (const [i, interrupted] of history.turns.entries()) {
    const turn = i + 1
    events.push({ type: 'turn/start', seq: SessionSeq(2 * i), time: 2 * turn, data: { turn } })
    const kind = interrupted ? 'interrupted' : 'completed'
    events.push({ type: 'turn/end', seq: SessionSeq(2 * i + 1), time: 2 * turn + 1, data: { turn, reason: { kind } } })
  }
  return events
}

function model(history: History) {
  const events = eventsFor(history)
  const cut = Math.min(history.cut, events.length)
  const types = events.map(event => event.type)
  const seq = events.length - 1
  return {
    events,
    range: events.slice(history.offset, history.offset + history.length),
    snapshot: {
      asOfSeq: seq, values: { [key]: types },
      meta: { [key]: { seq, registered: true, error: false, stateVersion: 1 } },
    },
    suffix: events.slice(cut).map(event => event.seq),
  }
}

async function disk(storage: 'sqlite' | 'jsonl', events: SessionEvent[], history: History) {
  const fixture = await persistenceFixture()
  const original = await fixture.mount(storage)
  {
    await using writer = await original.persistence.create(header)
    await writer.append(events.slice(0, history.cut))
    await writer.flush()
    await writer.append(events.slice(history.cut))
    await writer.flush()
  }
  await original.context.fiber.dispose()
  const { context, persistence } = await fixture.mount(storage)
  await context.plugin(PersistedSessionDataService)
  await register(context, [])
  const data = await context.sessionData.open(header.id, { mode: 'read' })
  {
    await using reopened = await persistence.open(header.id, 'write')
    const first = await reopened.read(history.offset, history.length)
    expect(first.events).toEqual(events.slice(history.offset, history.offset + history.length))
  }
  await using reader = await persistence.open(header.id, 'read')
  const range = (await reader.read(history.offset, history.length)).events
  return { events: await data.readEvents(), range, snapshot: context.sessionProjections.getProjections(data) }
}

async function drive(history: History, observe: (name: string, value: unknown) => void) {
  const ctx = new Context()
  try {
    await ctx.plugin(SessionStore)
    await ctx.plugin(MemorySessionDataService)
    const applied: number[] = []
    await register(ctx, applied)
    const memory = ctx.sessionData
    if (!(memory instanceof MemorySessionDataService)) throw new Error('Missing test memory provider')
    const events = eventsFor(history)
    const prefix = await memory.create(header, { seed: events.slice(0, history.cut) })
    const rows = checkpointRowsOf(ctx, prefix)
    await prefix.close()
    const data = await memory.create(header, { seed: events })
    const range = await data.readEvents(SessionLogOffset(history.offset), SessionLogOffset(history.offset + history.length))
    const baseline = { events: await data.readEvents(), range, snapshot: ctx.sessionProjections.getProjections(data) }
    await data.close()
    for (const backend of ['memory', 'jsonl', 'sqlite'] as const) {
      const actual = backend === 'memory' ? baseline : await disk(backend, structuredClone(events), history)
      observe(backend, actual)
      const log = { header, events: structuredClone(actual.events), eventState: 'detached' as const, inheritedEventCount: SessionLogOffset(0) }
      applied.length = 0
      const restored = memory.replayDecodedLog(log, { checkpoint: structuredClone(rows) })
      observe(backend + '-restore', { snapshot: ctx.sessionProjections.getProjections(restored), suffix: [...applied] })
      await restored.close()
    }
  } finally {
    await ctx.fiber.dispose()
  }
}

const law = 'Every backend preserves the ordered log and range. Checkpoint restore folds only the suffix and agrees with full replay.'
oracleProperty<History, ReturnType<typeof model>>({
  id: 'session-replay',
  owns: [
    'packages/session/session-projection/src/index.ts', 'packages/core/session-data/src/state.ts',
    'packages/session/session-persistence/src/storage-contract.ts',
    'packages/session/session-persistence-jsonl/src/storage.ts', 'packages/session/session-persistence-sqlite/src/sqlite.ts',
  ],
  law: {
    statement: law, authority: 'SessionHandle.read and SessionProjectionRegistry.getProjections',
    limits: 'Single writer, flushed batches, complete turns, no forks or physical corruption.',
  },
  histories: {
    arbitrary: fc.record({
      turns: fc.array(fc.boolean(), { maxLength: 4 }), chat: fc.boolean(),
      cut: fc.nat(8), offset: fc.nat(9), length: fc.nat(10),
    }),
    runs: 5, fixedSeeds: [7183],
    fixed: [
      { name: 'empty', history: { chat: false, turns: [], cut: 0, offset: 0, length: 0 } },
      { name: 'step boundary', history: { chat: true, turns: [], cut: 3, offset: 1, length: 3 } },
      { name: 'at end', history: { chat: false, turns: [true, false], cut: 4, offset: 3, length: 5 } },
    ],
  },
  model, driver: drive,
  check(_, trace, { events, range, snapshot, suffix }) {
    for (const backend of ['memory', 'jsonl', 'sqlite']) {
      const read = (name: string) => trace.find(item => item.checkpoint === name)?.value
      const failure = differs(backend, law, read(backend), { events, range, snapshot })
        ?? differs(backend + '-restore', law, read(backend + '-restore'), { snapshot, suffix })
      if (failure) return failure
    }
    return pass
  },
  timeout: 30000,
})

it('rebuilds rejected checkpoint rows from seq zero and respects an empty key selection', async () => {
  const ctx = new Context()
  try {
    await ctx.plugin(SessionStore)
    await ctx.plugin(MemorySessionDataService)
    const applied: number[] = []
    await register(ctx, applied)
    const memory = ctx.sessionData
    if (!(memory instanceof MemorySessionDataService)) throw new Error('Missing test memory provider')
    const events = oneTurnLog()
    const row = { ver: 1, seq: SessionSeq(1), val: ['stale'] }
    for (const invalid of [{ ...row, ver: 2 }, { ...row, seq: SessionSeq(events.length) }, { ...row, val: 0 }]) {
      applied.length = 0
      const data = memory.replayDecodedLog({
        header, events: structuredClone(events), eventState: 'detached', inheritedEventCount: SessionLogOffset(0),
      }, { checkpoint: { [key]: invalid } })
      try {
        expect(ctx.sessionProjections.getProjections(data, [])).toEqual({ asOfSeq: events.length - 1, values: {}, meta: {} })
        expect(ctx.sessionProjections.getProjections(data, [key]).values[key]).toEqual(events.map(event => event.type))
        expect(applied).toEqual(events.map(event => event.seq))
      } finally {
        await data.close()
      }
    }
  } finally {
    await ctx.fiber.dispose()
  }
})
