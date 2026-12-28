/**
 * Run against trusted local snapshots only. Generate tsgo and tsrs with scripts/verify-typert-parity.ts
 * and set DSH_TYPERT_SNAPSHOTS to their directory. Set DSH_TYPERT_NATIVE_ONLY=1 to compare these alone.
 * Otherwise generate ts6-stable as well, plus ts6 when DSH_TYPERT_INCLUDE_LEGACY=1.
 * DSH_VERIFY_TESTS='["verification/typert-runtime.oracle.mjs"]' pnpm exec vitest run --config verification/vitest.config.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect, isDeepStrictEqual } from 'node:util'
import { serialize } from 'node:v8'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { afterAll, expect, it } from 'vitest'
import { z } from 'zod'
import { typertContributors } from '../scripts/typert-contributors.ts'
import { byteChecks } from '../scripts/typert-runtime-bytes.mjs'
import { casesFor } from '../scripts/typert-runtime-cases.mjs'
import { loadSchemas } from '../scripts/typert-runtime-load.mjs'

const dir = process.env.DSH_TYPERT_SNAPSHOTS
if (!dir) throw new Error('Set DSH_TYPERT_SNAPSHOTS to the local parity snapshot directory.')
const nativeOnly = process.env.DSH_TYPERT_NATIVE_ONLY === '1'
if (nativeOnly && process.env.DSH_TYPERT_INCLUDE_LEGACY === '1') {
  throw new Error('DSH_TYPERT_NATIVE_ONLY and DSH_TYPERT_INCLUDE_LEGACY are mutually exclusive.')
}
const backends = ['tsgo']
if (!nativeOnly) backends.push('ts6-stable')
backends.push('tsrs')
if (process.env.DSH_TYPERT_INCLUDE_LEGACY === '1') backends.push('ts6')
const sources = backends.map((backend) => {
  const snapshot = JSON.parse(readFileSync(join(dir, backend + '.json'), 'utf8'))
  if (snapshot.backend !== backend) throw new Error('Unexpected snapshot backend: ' + snapshot.backend)
  const artifacts = new Map(snapshot.artifacts.map(artifact => [artifact.package, artifact]))
  if (artifacts.size !== snapshot.artifacts.length || !artifacts.size) throw new Error('Duplicate or empty package selection')
  return artifacts
})
const names = [...typertContributors(join(import.meta.dirname, '..'))]
  .filter(([, owner]) => owner.publishes).map(([name]) => name).sort()
for (const source of sources) expect([...source.keys()].sort()).toEqual(names)
const reports = new Map()

function inputs(schemas) {
  const cases = new Map()
  for (const schema of schemas) {
    for (const input of casesFor(schema)) {
      // Includes undefined, typed arrays and non-finite values. Keep distinct key orders.
      cases.set(serialize(input).toString('base64'), input)
    }
  }
  return cases.values()
}

function compare(left, right) {
  if (left.success !== right.success) return 'acceptance'
  if (!left.success) return isDeepStrictEqual(left.error.issues, right.error.issues) ? 'equal' : 'diagnostic'
  if (!isDeepStrictEqual(left.data, right.data)) return 'value'
  return JSON.stringify(left.data) === JSON.stringify(right.data) ? 'equal' : 'serialization'
}

function counters() {
  return { equal: 0, acceptance: 0, value: 0, diagnostic: 0, serialization: 0 }
}

async function exercise(name) {
  const sets = []
  for (const source of sources) {
    const loaded = await loadSchemas({ artifacts: [source.get(name)] })
    sets.push(loaded.get(name))
  }
  const keys = [...sets[0].keys()].sort()
  for (const set of sets) expect([...set.keys()].sort()).toEqual(keys)
  const stats = Object.fromEntries(backends.slice(1).map(engine => [engine, counters()]))
  const examples = {}
  const coverage = []
  const changedValues = []
  for (const key of keys) {
    const schemas = sets.map(set => set.get(key))
    const row = { key, accepted: 0, rejected: 0 }
    for (const input of inputs(schemas)) {
      const [reference, ...others] = schemas.map(schema => schema.safeParse(structuredClone(input)))
      row[reference.success ? 'accepted' : 'rejected']++
      for (const [i, result] of others.entries()) {
        const engine = backends[i + 1]
        const outcome = compare(reference, result)
        stats[engine][outcome]++
        if (outcome === 'equal') continue
        if (outcome === 'value') {
          const matches = schemas.map(schema => schema.def.type === 'union'
            ? schema.def.options.filter(branch => branch.safeParse(structuredClone(input)).success).length
            : null)
          changedValues.push({ key, engine, matches, input, reference: reference.data, candidate: result.data })
        }
        const id = engine + '/' + outcome
        if (Object.hasOwn(examples, id)) continue
        const show = parsed => parsed.success ? parsed.data : parsed.error.issues
        const brief = value => inspect(value, { depth: 5, maxArrayLength: 5, maxStringLength: 120 }).slice(0, 1600)
        examples[id] = { key, input: brief(input), tsgo: brief(show(reference)), candidate: brief(show(result)) }
      }
    }
    coverage.push(row)
  }
  reports.set(name, { stats, examples, coverage, changedValues })
  return { stats, coverage }
}

oracleProperty({
  id: 'typert-runtime-agreement',
  owns: ['packages/typert/generator/src/emit/emitter.ts', 'scripts/typert-analysis.ts'],
  law: {
    statement: 'The same inputs agree on acceptance and parsed values at every generated boundary.',
    authority: 'Host and Remote descriptors in the local tsgo snapshot, compared against ' + backends.slice(1).join(', ') + '.',
    limits: 'Bounded differential examples. Diagnostics and JSON order are measured separately. Shared bugs may escape.',
  },
  histories: names,
  label: name => name,
  timeout: 120000,
  model: () => ({ acceptance: 0, value: 0, missingCoverage: [] }),
  async driver(name, observe) {
    const { stats, coverage } = await exercise(name)
    const missingCoverage = coverage.filter(row => !row.accepted || !row.rejected).map(row => row.key)
    for (const [engine, { acceptance, value }] of Object.entries(stats)) observe(engine, { acceptance, value, missingCoverage })
  },
  check(_name, observations, expected) {
    const missing = differs('engines', 'All comparisons ran', observations.map(item => item.checkpoint), backends.slice(1))
    if (missing) return missing
    for (const { checkpoint, value } of observations) {
      const mismatch = differs(checkpoint, 'No missing witnesses or changed acceptance or values', value, expected)
      if (mismatch) return mismatch
    }
    return pass
  },
})

it('detects order-sensitive stripping even when both branches accept', () => {
  const a = z.object({ a: z.string() })
  const b = z.object({ b: z.string() })
  const first = z.union([a, b])
  const second = z.union([b, a])
  expect(casesFor(first).some(input => compare(first.safeParse(input), second.safeParse(input)) === 'value')).toBe(true)
})

it('keeps ordinary schedule.edit replies intact across branches', async () => {
  const name = '@deepseek-ai/dsh-schedule'
  for (const source of sources) {
    const schemas = (await loadSchemas({ artifacts: [source.get(name)] })).get(name)
    for (const face of ['host', 'remote']) {
      const schema = schemas.get(face + ':schedule/edit:result')
      for (const reply of [{ id: 'x', deleted: true }, { id: 'x', code: 'schedule_conflict' }, { id: 'x', code: 'schedule_not_found' }]) {
        expect(schema.parse(reply)).toStrictEqual(reply)
      }
    }
  }
})

it('preserves attachment paths, byte windows and decoded results', async () => {
  const results = {}
  for (const [i, source] of sources.entries()) {
    results[backends[i]] = await byteChecks({ artifacts: [...source.values()] })
    expect(results[backends[i]]).toStrictEqual(results.tsgo)
  }
  writeFileSync(join(dir, 'bytes.json'), JSON.stringify(results, null, 2) + '\n')
})

afterAll(() => {
  writeFileSync(join(dir, 'runtime.json'), JSON.stringify(Object.fromEntries(reports), null, 2) + '\n')
  expect([...reports.keys()].sort()).toEqual(names)
})
