import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { Ajv2020 } from 'ajv/dist/2020.js'
import * as fc from 'fast-check'
import { expect, it } from 'vitest'
import { buildConfigSchemaDocument } from '../../src/config-schema/document.ts'
import { createPatternCheck } from '../../src/config-schema/pattern.ts'
import { createConfigProjector } from '../../src/config-schema/projector.ts'
import type { NativeConfigSchema } from '../../src/config-schema/types.ts'

type Bounds = { min: number; width: number }
const law = 'The projected integer range includes both endpoints and rejects each immediate neighbor outside it.'
const ajv = new Ajv2020({ strict: false, addUsedSchema: false })

oracleProperty<Bounds, boolean[]>({
  id: 'app-boot-schema-bounds',
  owns: ['packages/boot/app-boot/src/config-schema/projector.ts'],
  law: {
    statement: law,
    authority: 'packages/boot/app-boot/src/config-schema/projector.ts',
    limits: 'Required integer inputs with finite inclusive endpoints and unit step, excluding loader expressions.',
  },
  histories: {
    arbitrary: fc.record({ min: fc.integer({ min: -500, max: 500 }), width: fc.nat(100) }),
    fixedSeeds: [3019], runs: 16,
    fixed: [{ name: 'singleton at zero', history: { min: 0, width: 0 } }],
  },
  model: () => [false, true, true, false, false],
  async driver({ min, width }, observe) {
    const max = min + width
    const native = { type: 'number', meta: { min, max, required: true, step: 1 } }
    const doc = await buildConfigSchemaDocument('test', [
      { name: 'limit', path: '/0', status: 'schema', native },
    ], new Map(), [])
    const accepts = ajv.compile(doc)
    observe('range', [min - 1, min, max, max + 1, min + 0.5].map(config => accepts([{ name: 'limit', config }])))
    ajv.removeSchema(doc)
  },
  check: (_, trace, expected) => differs('range', law, trace[0]?.value, expected) ?? pass,
})

it('reports projection errors at the declaring row and describes patch replacement', async () => {
  const native = { type: 'lazy', meta: {}, builder() { throw new Error('unavailable schema') } }
  const doc = await buildConfigSchemaDocument('test', [
    { path: '/0', name: 'missing', status: 'schema', native },
  ], new Map(), [])
  expect(doc['x-cordis']).toMatchObject({
    complete: false, diagnostics: [{ level: 'error', path: '/0', message: 'unavailable schema' }],
  })
  for (const key of ['includePatch', 'patch']) {
    expect(doc.$defs[key]).toMatchObject({ description: expect.stringContaining('config is replaced wholesale') })
  }
})

it('marks a loose lazy fallback as partial without invoking its builder', async () => {
  const project = await createConfigProjector()
  const inner: NativeConfigSchema = Object.assign({ type: 'number', meta: {} }, { [Symbol.for('schemastery')]: true })
  const projection = project({ type: 'lazy', meta: { loose: true }, inner }, 'test')
  expect(projection.schema).toMatchObject({
    'x-cordis': { loose: true, limitations: [expect.stringContaining('loose fallback')] },
  })
  expect(projection.acceptsMissing).toBe(true)
})

it('requires every regex alternative to preserve Unicode semantics', async () => {
  const portable = await createPatternCheck()
  expect(portable('\\D')).toBe(true)
  expect(portable('^abc$|^.$')).toBe(false)
  expect(portable('^abc$|^.$', 'u')).toBe(true)
})
