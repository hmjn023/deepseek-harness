import assert from 'node:assert/strict'
import { test } from 'node:test'
import { filesDigest } from './report.mjs'
import { metrics, packageMeasurement, prioritize, staleResult, wholePackage } from './rank.mjs'

test('syntax counts ignore comments, strings and type conditionals', () => {
  assert.deepEqual(metrics('a.ts', `
    type A<T> = T extends string ? true : false
    // if (x) test('ignored')
    if (a && b) return c ? 'it()' : d ?? e
    it.each([1, 2])('a', fn)
    test('b', fn)
  `), { branches: 4, tests: 2 })
})

test('more consumers and fewer tests raise priority, missing sources stay unranked', () => {
  const base = { files: 1, branches: 10, dependents: 2, tests: 2 }
  const rows = prioritize([
    { ...base, root: 'd', files: 0, branches: 0 },
    { ...base, root: 'c' },
    { ...base, root: 'b', tests: 0 },
    { ...base, root: 'a', dependents: 3, tests: 0 },
  ])
  assert.deepEqual(rows.map(r => r.root), ['a', 'b', 'c', 'd'])
  assert.equal(rows[0].priority, 100)
  assert.equal(rows[3].priority, null)
  assert.equal(prioritize([{ ...base, root: 'zero', branches: 0, tests: 0, dependents: 0 }])[0].priority, 0)
})

test('only local package-wide results with eligible mutants inform priority', () => {
  const root = 'packages/util/example'
  const config = { sources: [root + '/src/**/*.{ts,tsx}'], tests: [root + '/tests/**/*.spec.{ts,tsx}'] }
  const rows = ['Survived', 'NoCoverage', 'Timeout', 'Killed', 'RuntimeError', 'Ignored', 'CompileError']
    .map(status => ({ status }))
  const result = { target: 'example', imported: false, rows }
  const measurement = packageMeasurement(root, config, result)
  assert.equal(measurement.target, 'example')
  assert.equal(measurement.score, '3/5 (60.0%)')
  assert.equal(measurement.detected, 3)
  assert.equal(measurement.missed, 2)
  assert.equal(measurement.total, 5)
  for (const row of rows) assert.equal(measurement.counts[row.status], 1)
  assert.equal(wholePackage(root, config), true)
  assert.equal(wholePackage(root, { ...config, tests: [root + '/tests/a.spec.ts'] }), false)
  assert.equal(packageMeasurement(root, { ...config, sources: [root + '/src/index.ts'] }, result), undefined)
  assert.equal(packageMeasurement(root, config, { ...result, imported: true }), undefined)
  assert.equal(packageMeasurement(root, config, { ...result, rows: rows.slice(5) }), undefined)
  assert.equal(packageMeasurement(root, config, { ...result, rows: [...rows, { status: 'Pending' }] }), undefined)
})

test('stale seeds, code, tests, target identities and tool versions invalidate the signal', () => {
  const target = { name: 'ranking', seed: '1', sources: ['verification/rank.mjs'], tests: ['verification/rank.test.mjs'] }
  const result = { target: 'ranking', seed: '1', version: 'v1', imported: false,
    sources: filesDigest(target.sources), tests: filesDigest(target.tests) }
  assert.equal(staleResult(target, result, 'v1'), false)
  for (const changed of [{ target: 'other' }, { version: 'v0' }, { seed: '2' }, { sources: {} }, { tests: {} }]) {
    assert.equal(staleResult(target, { ...result, ...changed }, 'v1'), true)
  }
})

test('bonus damps tiny samples and preserves both static and non-vendor ranks', () => {
  const base = { files: 1, branches: 10, dependents: 2, tests: 10 }
  const rows = prioritize([
    { ...base, root: 'a' },
    { ...base, root: 'b', mutation: { missed: 1, total: 1 } },
    { ...base, root: 'c', mutation: { missed: 10, total: 50 } },
    { ...base, root: 'd', mutation: { missed: 25, total: 25 } },
    { ...base, root: 'vendor/e', tests: 0 },
  ])
  assert.deepEqual(rows.map(row => row.root), ['vendor/e', 'd', 'c', 'b', 'a'])
  assert.deepEqual(rows.map(row => row.bonus), [0, 10, 2, 0.5, 0])
  assert.deepEqual(rows.map(row => row.staticRank), [1, 5, 4, 3, 2])
  assert.deepEqual(rows.map(row => row.rank), [1, 2, 3, 4, 5])
  assert.deepEqual(rows.map(row => row.staticNonVendorRank), [undefined, 4, 3, 2, 1])
  assert.deepEqual(rows.map(row => row.nonVendorRank), [undefined, 1, 2, 3, 4])
  assert.equal(rows[4].priority, rows[4].staticPriority)
})
