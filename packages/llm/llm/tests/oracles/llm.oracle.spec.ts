import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import * as fc from 'fast-check'
import { expect, it, vi } from 'vitest'
import { normalizeLlmFailure } from '../../src/adapter-failure.ts'
import LlmRuntime, {
  createMessage, isContextWindowExceededError, LlmAdapter, RetryPolicySchema,
  type GenerateOptions, type LlmResolvedModelInfo, type ReasoningEffortId, type StreamChunk,
} from '../../src/index.ts'

class Probe extends LlmAdapter {
  last?: GenerateOptions
  info: Partial<LlmResolvedModelInfo> = {}

  override async listModels(provider: string) {
    return [{ provider, id: 'm', name: 'Model', description: 'Advertised' }]
  }

  override async resolveModel(provider: string, model: string) {
    return { provider, id: model, name: 'Model', ...this.info }
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.last = options
    yield { type: 'finish', reason: { kind: 'max-tokens' } }
  }
}

async function collect(stream: AsyncIterable<StreamChunk>) {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

async function setup() {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  return ctx
}

const route = { provider: 'active', model: 'm' }
const replayState = { token: 'opaque' }
type Action = 'attach' | 'detach' | 'conflict'
const law = 'Only a shared adapter can replay historical state. A conflicting replacement leaves ownership unchanged.'

function model(history: Action[]) {
  let shared = false
  return history.map((action) => {
    if (action !== 'conflict') shared = action === 'attach'
    return { rejected: action === 'conflict', replay: shared ? replayState : null }
  })
}

async function drive(history: Action[], observe: (key: string, state: unknown) => void) {
  const ctx = await setup()
  try {
    const probe = new Probe()
    const handle = ctx.llm.registerAdapter(['active'], probe)
    ctx.llm.registerAdapter(['reserved'], new Probe())
    const message = createMessage({
      role: 'assistant', content: [{ type: 'text', text: 'history' }],
      source: { kind: 'model', provider: 'old', model: 'm', replayState },
    })
    for (const [i, action] of history.entries()) {
      let rejected = false
      try {
        const routes = action === 'detach' ? ['active'] : ['active', 'old']
        if (action === 'conflict') routes.push('reserved')
        handle.replace(routes)
      } catch (error) {
        expect(error).toMatchObject({ code: 'DUPLICATE_ADAPTER' })
        rejected = true
      }
      const chunks = await collect(ctx.llm.stream({ ...route, messages: [message] }))
      expect(chunks).toEqual([{ type: 'finish', reason: { kind: 'max-tokens' } }])
      const sent = probe.last?.messages[0]
      if (sent?.role !== 'assistant') throw new Error('Missing assistant history')
      expect(message.source.replayState).toEqual(replayState)
      observe(String(i), { rejected, replay: sent.source.replayState ?? null })
    }
  } finally {
    await ctx.fiber.dispose()
  }
}

oracleProperty<Action[], ReturnType<typeof model>>({
  id: 'llm-replay-ownership',
  owns: ['packages/llm/llm/src/index.ts'],
  law: {
    statement: law, authority: 'packages/llm/llm/README.md#invariants',
    limits: 'One historical assistant message, one live route and one reserved by another adapter. No network.',
  },
  histories: {
    arbitrary: fc.array(fc.constantFrom<Action>('attach', 'detach', 'conflict'), { minLength: 1, maxLength: 6 }),
    fixedSeeds: [4193], runs: 16,
    fixed: [{ name: 'replay after rollback and revocation', history: ['conflict', 'attach', 'conflict', 'detach'] }],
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

it('keeps catalog descriptions and validates exact identity and effort support before dispatch', async () => {
  const ctx = await setup()
  try {
    const probe = new Probe()
    ctx.llm.registerAdapter(['active'], probe)
    await expect(ctx.llm.listModels('active')).resolves.toEqual([
      { provider: 'active', id: 'm', name: 'Model', description: 'Advertised' },
    ])
    const id = brandString<ReasoningEffortId>('normal')
    await expect(ctx.llm.resolveCallConfig({ ...route, reasoningEffort: id }))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_REASONING_EFFORT' })
    probe.info = { id: 'another' }
    await expect(ctx.llm.resolveModelInfo('active', 'm')).rejects.toMatchObject({ code: 'INVALID_MODEL_INFO' })
    probe.info = { toolUpdate: 'addition-only', reasoning: { efforts: [{ id, name: 'Normal' }], defaultEffort: id } }
    await expect(ctx.llm.resolveCallConfig(route)).resolves.toEqual({ ...route, reasoningEffort: id })
  } finally {
    await ctx.fiber.dispose()
  }
})

it('annotates max-token finishes only when the context actually reduced the request cap', async () => {
  const ctx = await setup()
  try {
    const probe = new Probe()
    probe.info = { context: { contextWindow: 4096 } }
    ctx.llm.registerAdapter(['active'], probe)
    const finish = (maxTokens: number) => collect(ctx.llm.stream({ ...route, maxTokens, messages: [] }))
    expect(await finish(512)).toEqual([{ type: 'finish', reason: { kind: 'max-tokens' } }])
    const chunks = await finish(8192)
    const sent = probe.last?.maxTokens
    expect(sent).toBeGreaterThan(0)
    expect(sent).toBeLessThan(4096)
    expect(chunks).toEqual([{ type: 'finish', reason: { kind: 'max-tokens', maxTokens: sent } }])
  } finally {
    await ctx.fiber.dispose()
  }
})

it('commits detached directory entries despite a failed observer and preserves the original discovery', async () => {
  const ctx = await setup()
  const warn = vi.spyOn(ctx.logger, 'warn').mockImplementation(() => undefined)
  try {
    const failure = new Error('observer failed')
    ctx.on('llm/adapters-updated', () => { throw failure })
    const entry = { provider: 'active', displayName: 'Active', settingsNs: 'draft', settingsPath: ['a'] }
    ctx.llm.registerConfigurableProviders([entry])
    entry.settingsPath.push('mutated')
    expect(ctx.llm.listConfigurableProviders()).toEqual([{ ...entry, settingsPath: ['a'] }])
    expect(warn).toHaveBeenCalledWith(failure)
    ctx.llm.registerModelDiscovery('draft', async () => [{ id: 'm' }])
    expect(() => ctx.llm.registerModelDiscovery('draft', async () => [])).toThrow(/already registered/)
    await expect(ctx.llm.discoverModels('draft', { baseURL: 'https://example.test' })).resolves.toEqual([{ id: 'm' }])
    await expect(ctx.llm.remoteDiscoverModels('draft', {}, new AbortController().signal))
      .rejects.toMatchObject({ code: 'llm/model-discovery-rejected' })
  } finally {
    await ctx.fiber.dispose()
    warn.mockRestore()
  }
})

it('handles provider whitespace, rejects impossible HTTP statuses and accepts always-retry configuration', () => {
  expect(isContextWindowExceededError('prompt is   too large for the model')).toBe(true)
  for (const status of [99, 200.5, 600]) {
    const failure = { message: 'retry', code: 'PROVIDER', status }
    const error = Object.assign(new Error('retry'), { code: failure.code, failure })
    expect(normalizeLlmFailure(error)).toEqual({ message: 'retry', code: 'UNKNOWN' })
  }
  expect(RetryPolicySchema({ mode: 'always' })).toMatchObject({ mode: 'always' })
})
