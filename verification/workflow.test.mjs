import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { compare, invalidTransform, markdown, sample, score, snapshot } from './report.mjs'
import { affected, expand, load, readJson, workspace } from './targets.mjs'

const target = load('inbox')
const source = target.sources[0]
const location = { start: { line: 2, column: 1 }, end: { line: 2, column: 4 } }
function report(...statuses) {
  const mutants = statuses.map((status, i) => ({
    status, id: String(i), mutatorName: 'BooleanLiteral', replacement: 'false', location,
  }))
  return { framework: { name: 'mutator', version: '1' }, files: {
    [source]: { source: readFileSync(source, 'utf8'), mutants },
  } }
}

test('migrated suites include their original oracles and models', () => {
  for (const name of ['inbox', 'session']) {
    const suite = load(name)
    assert.ok(suite.oracles.some(file => file.endsWith(`/${name}.oracle.spec.ts`)))
    assert.ok(suite.models.includes(`verification/models/${name}.tla.ts`))
  }
  const ids = readJson('verification/targets/' + load('session').sample)
  assert.equal(new Set(ids).size, 115)
})

test('misspelled patterns cannot silently narrow a suite', () => {
  assert.throws(() => expand([source, 'packages/missing-package/src/*.ts']), /No files matched/)
  assert.throws(() => load('../models'))
})

test('affected targets include transitive dependencies even with cycles', () => {
  const graph = new Map([
    ['packages/core/agent-loop', ['packages/a/a']], ['packages/a/a', ['packages/b/b']],
    ['packages/b/b', ['packages/a/a']], ['apps/unrelated', []],
  ])
  assert.ok(affected(target, ['packages/b/b/src/file.ts'], graph))
  assert.ok(affected(target, ['vitest.config.ts'], graph))
  assert.ok(affected(target, ['verification/models/inbox.tla.ts'], graph))
  assert.ok(!affected(target, ['apps/unrelated/src/main.ts', 'verification/targets/session.json'], graph))
  assert.ok(workspace().has('packages/core/agent-loop'))
})

test('sampling ignores report order and does not select ignored entries', () => {
  const raw = report('Ignored', 'Pending', 'Survived', 'Killed')
  const ids = sample(raw, 2)
  raw.files[source].mutants.reverse()
  assert.deepEqual(sample(raw, 2), ids)
  assert.ok(!ids.includes('0'))
  assert.throws(() => sample(raw, 4))
})

test('unselected mutants never affect the denominator, even with cached verdicts', () => {
  const raw = report('Survived', 'Killed', 'Pending', 'NoCoverage')
  assert.equal(score(snapshot(target, raw, ['1', '3'])), '1/2 (50.0%)')
  assert.throws(() => snapshot(target, raw, ['2']), /Unfinished/)
  assert.throws(() => snapshot(target, raw, ['0', 'missing']), /Missing/)
  assert.throws(() => snapshot(target, raw, ['0', '0']))
  assert.throws(() => snapshot(target, raw, []))
})

test('reports flag lost detections even when the total score rises', () => {
  const before = snapshot(target, report('Killed', 'Survived', 'NoCoverage'))
  const after = snapshot(target, report('Survived', 'Killed', 'Killed'))
  const delta = compare(before, after)
  assert.equal(delta.lost, 1)
  assert.equal(delta.gained, 2)
  assert.match(markdown(before, after, delta), /gained 2 · lost 1/)
})

test('mismatched code, mutation, tool version, seed or eligibility invalidates a comparison', () => {
  const raw = report('Killed')
  const result = snapshot(target, raw)
  for (const patch of [{ version: '2' }, { seed: '42' }, { sources: {} }, { rows: [] }]) {
    assert.throws(() => compare(result, { ...result, ...patch }))
  }
  for (const patch of [{ replacement: 'true' }, { status: 'Ignored' }, { id: 'other' }]) {
    assert.throws(() => compare(result, { ...result, rows: [{ ...result.rows[0], ...patch }] }))
  }
  raw.files[source].source += ' '
  assert.throws(() => snapshot(target, raw), /changed source/)
})

test('a new target needs no script edits, protects its baseline and fails on a regression', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-verify-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const cli = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, 'cli.mjs'), ...args], { cwd, encoding: 'utf8' })
  const root = 'packages/example/queue'
  for (const folder of ['verification/targets', root + '/src', root + '/tests']) mkdirSync(join(cwd, folder), { recursive: true })
  writeFileSync(join(cwd, root, 'package.json'), '{}')
  writeFileSync(join(cwd, root, 'src/index.ts'), 'export const ok = true')
  writeFileSync(join(cwd, root, 'tests/check.spec.ts'), '')
  assert.equal(cli('init', root).status, 0)
  assert.match(cli('init', root).stderr, /EEXIST/)
  const input = join(cwd, 'fixture.json')
  function fixture(status) {
    const raw = report(status)
    writeFileSync(input, JSON.stringify({
      framework: raw.framework, testFiles: {},
      files: { [root + '/src/index.ts']: { ...raw.files[source], source: 'export const ok = true' } },
    }))
  }
  fixture('Killed')
  assert.equal(cli('baseline', 'queue', '--from', input).status, 0)
  assert.match(cli('baseline', 'queue', '--from', input).stderr, /Baseline exists/)
  fixture('Survived')
  const regression = cli('compare', 'queue', '--from', input)
  assert.equal(regression.status, 1)
  assert.match(regression.stdout, /0\/1 .*\| 0 \| 1/)
  assert.equal(cli('report').status, 0)
  assert.match(readFileSync(join(cwd, '.mutator/verification/index.md'), 'utf8'), /queue\/report.md/)
})

test('decorated candidates require verdicts from before the decorator transform', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-decorators-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'service.ts')
  const result = { rows: [{ file }] }
  writeFileSync(file, 'class Service {\n  @Remote("lookup")\n  lookup() {}\n}')
  assert.equal(invalidTransform(result), true)
  assert.equal(invalidTransform({ ...result, beforeDecorators: true }), false)
  writeFileSync(file, 'class Service { lookup() {} }')
  assert.equal(invalidTransform(result), false)
})

test('new package targets resolve their oracles and models, including host-only specs', () => {
  for (const id of ['core-session', 'llm', 'inspector', 'values']) {
    const suite = load(id)
    const suffix = id === 'inspector' ? '.oracle.host.spec.ts' : '.oracle.spec.ts'
    assert.ok(suite.oracles.some(file => file.endsWith('/' + id + suffix)))
    assert.ok(suite.models.includes('verification/models/' + id + '.tla.ts'))
  }
})
