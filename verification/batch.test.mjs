import assert from 'node:assert/strict'
import { test } from 'node:test'
import { action, options, plan } from './batch.mjs'

test('reject invalid limits and unknown flags before scanning', () => {
  for (const args of [['--sample', '0'], ['--top', '-1'], ['--top', '1e2'], ['--overwrite']]) {
    assert.throws(() => options(args))
  }
  assert.deepEqual({ ...options([]) }, { top: 10, sample: 50 })
})

test('preserve exact non-vendor positions and resume registered suites', () => {
  const root = 'packages/core/session'
  const configs = [{ name: 'core-session', config: {
    sources: [root + '/src/**/*.{ts,tsx}'], tests: [root + '/tests/**/*.spec.{ts,tsx}'],
  } }]
  const rows = [
    { root: 'vendor/example' },
    { root: 'packages/a/measured', nonVendorRank: 1, mutation: { target: 'measured' } },
    { root, nonVendorRank: 2 },
    { root: 'packages/b/unsupported', nonVendorRank: 3 },
    { root: 'packages/c/new', nonVendorRank: 4, initName: 'new' },
    { root: '.' },
  ]
  const jobs = plan(rows, configs, { top: 3 })
  assert.deepEqual(jobs.map(job => job.name), ['measured', 'core-session', undefined])
  assert.equal(action(jobs[2], null, {}), 'unsupported')
  assert.equal(action(jobs[1], null, {}), 'measure')
  const previous = { selection: ['a', 'b'] }
  assert.equal(action(jobs[1], previous, { sample: 2 }), 'blocked')
  assert.equal(action(jobs[0], previous, { sample: 2 }), 'reuse')
  assert.equal(action(jobs[0], previous, { sample: 1 }), 'blocked')
  assert.equal(action(jobs[0], previous, { sample: 1, replace: true }), 'measure')
  const next = plan(rows, configs, { next: true, top: 10 })
  assert.deepEqual(next.map(job => job.rank), [2, 3, 4])
  assert.deepEqual(next.map(job => job.register), [false, false, true])
})
