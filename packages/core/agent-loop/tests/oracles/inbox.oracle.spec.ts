import { Context } from '@deepseek-ai/cordis'
import type { InboxTarget } from '@deepseek-ai/dsh-agent'
import { createLiveSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId, UserMessage } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import * as fc from 'fast-check'
import { inboxProjectionDefinition, ReactLoopInbox } from '../../src/inbox.ts'

type Edit = { kind: 'edit'; target: InboxTarget; start: number; count: number }
type Boundary = { kind: 'start' | 'interrupt' | 'returned-interrupt' | 'return' | 'discard'; target: InboxTarget }
type History = (Edit | Boundary)[]

const target = fc.constantFrom<InboxTarget>('next-turn', 'next-step')
const coordinate = fc.constantFrom(-9, -1.5, -1, 0, 0.5, 1, 1.5, 9)
const edit = fc.record({ kind: fc.constant('edit' as const), target, start: coordinate, count: coordinate })
const boundary = fc.record({ kind: fc.constantFrom<Boundary['kind']>('start', 'interrupt', 'returned-interrupt', 'return', 'discard'), target })

// Each edit inserts one fresh identity. Native splice supplies the reference semantics.
function model(history: History) {
  const turns: number[] = []
  const steps: number[] = []
  return history.map((action, index) => {
    const queue = action.target === 'next-turn' ? turns : steps
    const batch = action.kind === 'edit'
      ? queue.splice(action.start, action.count, index)
      : steps.splice(0).concat(turns.splice(0, Number(action.target === 'next-turn')))
    if (action.kind === 'interrupt' || action.kind === 'return' || action.kind === 'returned-interrupt') turns.unshift(...batch)
    if (action.kind === 'discard') {
      turns.length = 0
      steps.length = 0
    }
    return { batch, turns: [...turns], steps: [...steps], pending: turns.length + steps.length > 0 }
  })
}

async function drive(history: History, observe: (checkpoint: string, value: unknown) => void) {
  const ctx = new Context()
  try {
    await ctx.plugin(SessionStore)
    await ctx.plugin(MemorySessionDataService)
    await ctx.plugin(SessionProjectionRegistry)
    const projection = await ctx.sessionProjections.register(inboxProjectionDefinition)
    const session = await createLiveSession(ctx, { id: brandString<SessionId>('inbox-oracle') })
    const inbox = new ReactLoopInbox(() => projection.stateOf(session), session, {
      emit() {},
      async serial() { throw new Error('unexpected serial dispatch') },
      waterfall() { throw new Error('unexpected waterfall dispatch') },
    })
    const ids = new Map<string, number>()
    const identify = (message: UserMessage) => ids.get(message.id)
    let turn = 0
    for (const [index, action] of history.entries()) {
      let batch: UserMessage[]
      if (action.kind === 'edit') {
        const message = createUserMessage({ content: [{ type: 'text', text: String(index) }], source: { kind: 'user' } })
        ids.set(message.id, index)
        batch = inbox.splice(action.target, action.start, action.count, [message])
      } else {
        turn += 1
        session.append('turn/start', { turn })
        batch = inbox.claim(action.target, turn)
        if (action.kind === 'start') {
          session.append('step/start', { turn, step: 1 })
          session.append('step/end', { turn, step: 1 })
        }
        if (action.kind === 'discard') inbox.clear()
        if (action.kind === 'return' || action.kind === 'discard' || action.kind === 'returned-interrupt') inbox.returnClaims()
        const interrupted = action.kind === 'interrupt' || action.kind === 'returned-interrupt'
        const kind = interrupted ? 'interrupted' : 'completed'
        session.append('turn/end', { turn, reason: { kind } })
        if (interrupted) {
          inbox.restoreInterrupted()
          inbox.restoreInterrupted()
        }
      }
      observe(String(index), {
        batch: batch.map(identify), turns: inbox.nextTurn.map(identify),
        steps: inbox.nextStep.map(identify), pending: inbox.hasPending,
      })
    }
  } finally {
    await ctx.fiber.dispose()
  }
}

const law = 'A step takes all steering messages before at most one turn. Only unopened, retained batches return in order.'

oracleProperty<History, ReturnType<typeof model>>({
  id: 'inbox-settlement',
  owns: ['packages/core/agent-loop/src/inbox.ts'],
  law: {
    statement: law,
    authority: 'packages/core/agent-loop/README.md#returned-input',
    limits: 'Fresh IDs, one claim per turn, memory persistence and immediate recovery before the next edit.',
  },
  histories: {
    arbitrary: fc.array(fc.oneof(edit, edit, boundary), { minLength: 1, maxLength: 12 }),
    runs: 32,
    fixedSeeds: [7421],
    fixed: [{
      name: 'oversized removal at a fractional offset keeps the prefix',
      history: [
        { kind: 'edit', target: 'next-turn', start: 0, count: 0 },
        { kind: 'edit', target: 'next-turn', start: 1, count: 0 },
        { kind: 'edit', target: 'next-turn', start: 1.5, count: 9 },
      ],
    }, {
      name: 'steering input alone is pending and a step can consume it without taking a turn message',
      history: [
        { kind: 'edit', target: 'next-step', start: 0, count: 0 },
        { kind: 'edit', target: 'next-turn', start: 0, count: 0 },
        { kind: 'start', target: 'next-step' },
        { kind: 'start', target: 'next-turn' },
      ],
    }, {
      name: 'interruption between return and turn closure must not duplicate input',
      history: [
        { kind: 'edit', target: 'next-turn', start: 0, count: 0 },
        { kind: 'returned-interrupt', target: 'next-turn' },
      ],
    }, {
      name: 'restore twice before discarding the next batch',
      history: [
        { kind: 'edit', target: 'next-turn', start: 0, count: 0 },
        { kind: 'edit', target: 'next-step', start: 0, count: 0 },
        { kind: 'interrupt', target: 'next-turn' },
        { kind: 'discard', target: 'next-turn' },
      ],
    }],
  },
  model,
  driver: drive,
  check: (_, trace, expected) => {
    for (const [index, state] of expected.entries()) {
      const mismatch = differs(String(index), law, trace[index]?.value, state)
      if (mismatch) return mismatch
    }
    return pass
  },
})
