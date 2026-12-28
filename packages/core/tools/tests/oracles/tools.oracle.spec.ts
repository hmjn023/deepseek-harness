import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ToolCallId } from '@deepseek-ai/dsh-llm'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import * as fc from 'fast-check'
import { expect, it } from 'vitest'
import ToolRuntime, {
  defineTool, parameterSchemaSpecToJsonSchema, valueSchemaSpecToJsonSchema,
} from '../../src/index.ts'

async function install(ctx: Context) {
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
}

function call(id: number) {
  return { type: 'tool-call' as const, id: brandString<ToolCallId>(String(id)), name: 'probe', arguments: '{}' }
}

type Batch = { size: number; abortAt: number }
const law = 'Ordered policy denials settle before the next call. After abort, skipped calls get synthetic results without running policy.'

function model({ size, abortAt }: Batch) {
  const ids = Array.from({ length: size }, (_, i) => String(i))
  return {
    stages: ids.slice(0, abortAt + 1).flatMap(id => ['policy-' + id, 'result-' + id]),
    results: ids.map((id, i) => [id, i <= abortAt ? 'denied' : 'ABORTED_BEFORE_DISPATCH']),
  }
}

oracleProperty<Batch, ReturnType<typeof model>>({
  id: 'tools-batch-policy-abort',
  owns: ['packages/core/tools/src/batch.ts', 'packages/core/tools/src/pipeline.ts'],
  law: {
    statement: law,
    authority: 'packages/core/tools/README.md#execution-and-cancellation',
    limits: 'Standalone parallel-safe calls, immediate policy denials and cancellation while a policy resolves.',
  },
  histories: {
    arbitrary: fc.record({ size: fc.integer({ min: 1, max: 5 }), abortAt: fc.integer({ min: 0, max: 5 }) }),
    runs: 12, fixedSeeds: [1701],
    fixed: [
      { name: 'abort at the first policy', history: { size: 3, abortAt: 0 } },
      { name: 'all policies resolve', history: { size: 3, abortAt: 3 } },
    ],
  },
  model,
  async driver({ size, abortAt }, observe) {
    const ctx = new Context()
    try {
      await install(ctx)
      const controller = new AbortController()
      const stages: string[] = []
      ctx.tools.register(defineTool({
        name: 'probe', description: 'Record the policy boundary', parameters: {},
        isConcurrencySafe: () => true,
        output: { schema: { type: 'null' }, render: () => [] },
        async execute() { throw new Error('Denied calls must not execute') },
      }))
      ctx.on('tools/pre-execute', async (exec) => {
        stages.push('policy-' + exec.callId)
        if (exec.callId === String(abortAt)) controller.abort()
        return { kind: 'deny', reason: 'denied' }
      })
      ctx.on('tools/result', (exec) => { stages.push('result-' + exec.callId) })
      const calls = Array.from({ length: size }, (_, i) => call(i))
      const batch = await ctx.tools.execute({ calls, signal: controller.signal })
      const results = batch.results.map(({ callId, result }) => [callId, result.error?.info?.code ?? result.error?.message])
      observe('settled', { stages, results })
    } finally {
      await ctx.fiber.dispose()
    }
  },
  check: (_, trace, expected) => differs('settled', law, trace[0]?.value, expected) ?? pass,
})

it('keeps the invalid projector name and reason on the committed failure', async () => {
  const ctx = new Context()
  try {
    await install(ctx)
    ctx.tools.register(defineTool({
      name: 'probe', description: 'Return non-JSON metadata', parameters: {},
      output: { schema: { type: 'string' }, render: () => [], presentationMeta: () => NaN },
      async execute() { return 'ok' },
    }))
    const batch = await ctx.tools.execute({ calls: [call(0)], signal: new AbortController().signal })
    expect(batch.results[0]?.result.error?.message).toContain('output.presentationMeta returned non-lossless JSON')
  } finally {
    await ctx.fiber.dispose()
  }
})

it('reports invalid author input at the property and nested branch paths', () => {
  const parameters = { id: null }
  // @ts-expect-error A JavaScript author can supply an invalid property.
  expect(() => parameterSchemaSpecToJsonSchema(parameters)).toThrow('parameters.id must be a value schema object')
  const schema = { oneOf: [{ type: 'null' }, { type: 'object' }] } as const
  // @ts-expect-error The object branch is missing additionalProperties.
  expect(() => valueSchemaSpecToJsonSchema(schema)).toThrow('schema.oneOf[1].additionalProperties must be explicitly true or false')
})
