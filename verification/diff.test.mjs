import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { baseline, batches, changes, compareFailures, productInputs } from './diff-plan.mjs'
import DiffReporter from './diff-reporter.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'verification-diff-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
  const write = (name, data) => writeFileSync(join(root, name), JSON.stringify(data))
  git('init', '-q')
  write('package.json', { scripts: {} })
  write('old name', 1)
  git('add', '.')
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.org', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'fixture')
  return { root, git, write }
}

test('Git selection preserves rename owners, staged changes, working changes and untracked files', t => {
  const { root, git, write } = fixture(t)
  renameSync(join(root, 'old name'), join(root, 'new name'))
  git('add', '-A')
  write('package.json', { scripts: { 'verify:diff': 'node verification/diff.mjs' } })
  write('untracked', true)
  const { sha, files } = changes(root, 'HEAD')
  assert.deepEqual(files, ['new name', 'old name', 'package.json', 'untracked'])
  assert.deepEqual(productInputs(root, sha, files), ['new name', 'old name', 'untracked'])
  write('package.json', { scripts: { test: 'changed' } })
  assert.deepEqual(productInputs(root, sha, files), files)
  assert.throws(() => changes(root, '--all'))
})

test('only the recorded ancestor and compatible runtime can supply failure names', t => {
  const { root, git, write } = fixture(t)
  const commit = git('rev-parse', 'HEAD')
  const tree = git('rev-parse', 'HEAD^{tree}')
  const file = 'verification/baselines/' + tree + '.json'
  mkdirSync(join(root, 'verification/baselines'), { recursive: true })
  mkdirSync(join(root, 'node_modules/vitest'), { recursive: true })
  write('node_modules/vitest/package.json', { version: '4.1.11' })
  const environment = { platform: process.platform, arch: process.arch, node: process.versions.node, vitest: '4.1.11' }
  const data = { schema: 1, tree, environment, lanes: {} }
  assert.ok(baseline(root, 'HEAD').unavailable)
  write(file, data)
  assert.deepEqual(baseline(root, 'HEAD'), { ...data, commit })
  write(file, { ...data, environment: { ...environment, node: '0' } })
  assert.ok(baseline(root, 'HEAD').unavailable)
  write(file, { ...data, tree: tree.slice(0, 10) })
  assert.throws(() => baseline(root, 'HEAD'), /Invalid baseline/)
})

test('master history preserves per-lane counts, names, duplicates and suite errors separately', () => {
  const { lanes } = JSON.parse(readFileSync('verification/baselines/432f09ce4b1e2da2c51a6e1c567bf2046d992018.json', 'utf8'))
  assert.deepEqual(['unit', 'web', 'expected', 'snapshot', 'e2e'].map(key => lanes[key].failures.length), [14, 119, 2, 14, 12])
  assert.equal(lanes.web.suiteFailures.length, 15)
  const item = lanes.web.failures[0]
  const report = { failures: [item, item, { ...item, file: 'other.ts' }], suiteFailures: [item, lanes.web.suiteFailures[0]] }
  assert.equal(compareFailures(report, lanes.web).matched.length, 2)
  assert.equal(compareFailures(report, lanes.web).unmatched.length, 3)
  assert.equal(compareFailures(report, lanes.unit).matched.length, 0)
  assert.equal(compareFailures(report).unmatched.length, 5)
})

test('Web batches preserve isolated owners, slice projects and empty plans', () => {
  const serial = 'apps/web/tests/hmr-live.e2e.ts'
  const sliced = 'apps/web/tests/forge-panel.e2e.ts'
  assert.deepEqual(batches('web', []), [])
  const [first, pool] = batches('web', [sliced, serial])
  assert.deepEqual(first, { files: [serial], args: ['--project=web-serial'] })
  assert.deepEqual(pool.files, [sliced])
  assert.ok(pool.args.includes('--project=web-slice:*'))
  assert.equal(batches('web', [serial]).length, 1)
})

test('reporter keeps nested names and errors but discards sensitive diagnostics', t => {
  const { root } = fixture(t)
  const path = join(root, 'report.json')
  const previous = process.env.DSH_DIFF_REPORT
  process.env.DSH_DIFF_REPORT = path
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_DIFF_REPORT
    else process.env.DSH_DIFF_REPORT = previous
  })
  const mod = { type: 'module', relativeModuleId: 'tests/a.ts', errors: () => [] }
  const suite = { type: 'suite', name: 'group', parent: mod, errors: () => ['secret'] }
  const tasks = ['passed', 'skipped', 'failed'].map(state => ({ type: 'test', parent: suite, name: state, result: () => ({ state }) }))
  mod.children = { allSuites: () => [suite], allTests: () => tasks }
  new DiffReporter().onTestRunEnd([mod], ['secret'], 'failed')
  const text = readFileSync(path, 'utf8')
  assert.ok(!text.includes('secret'))
  assert.deepEqual(JSON.parse(text), {
    reason: 'failed', errors: 1, files: ['tests/a.ts'], passed: 1, skipped: 1,
    failures: [{ file: 'tests/a.ts', name: 'group > failed' }],
    suiteFailures: [{ file: 'tests/a.ts', name: 'group' }],
  })
})

function list(...args) {
  return JSON.parse(execFileSync(process.execPath, ['verification/diff.mjs', '--list', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 ** 2,
  }))
}

test('workflow edits select self-tests and retain the product scope in mixed changes', () => {
  const workflows = ['.github/workflows/ci.yml', '.github/workflows/removed.yaml', '.github/workflows/windows-package.yml']
  const plan = list(...workflows.flatMap(file => ['--path', file]))
  assert.deepEqual(plan.change.files, workflows)
  assert.equal(plan.self, true)
  for (const name of ['ci', 'windows-package', 'macos-package']) {
    assert.ok(plan.lanes.unit.files.includes('scripts/' + name + '-workflow.spec.ts'))
  }
  assert.ok(plan.lanes.unit.files.length < plan.lanes.unit.total)
  assert.deepEqual(plan.lanes.web.files, [])

  const unit = 'packages/util/deque/tests/deque.spec.ts'
  const web = 'apps/web/tests/composer-shortcuts.e2e.ts'
  const mixed = list('--path', workflows[0], '--path', unit, '--path', web)
  assert.equal(mixed.self, true)
  assert.ok(mixed.lanes.unit.files.includes(unit))
  assert.ok(mixed.lanes.unit.files.includes('scripts/ci-workflow.spec.ts'))
  assert.deepEqual(mixed.lanes.web.files, [web])
})

test('CLI prints complete JSON for broad changes and rejects ambiguous selections', () => {
  const plan = list('--path', 'pnpm-lock.yaml')
  for (const lane of ['unit', 'web']) {
    assert.ok(plan.lanes[lane].total > 0)
    assert.equal(plan.lanes[lane].files.length, plan.lanes[lane].total)
  }
  const file = 'packages/util/deque/tests/deque.spec.ts'
  const selected = list('--path', file, '--path', 'verification/diff.mjs')
  assert.deepEqual(selected.lanes.unit.files, [file])
  assert.deepEqual(selected.lanes.web.files, [])
  assert.equal(selected.self, true)
  for (const args of [['HEAD', '--path', file], ['--path', '../outside'], ['--workers', '0'], ['--lane', 'typo']]) {
    assert.throws(() => list(...args))
  }
})

test('repository metadata stays out of product lanes without hiding mixed runtime changes', () => {
  const metadata = ['.gitignore', '.agents/notes/implemented/process/foo.i18n.yaml', '.github/issue-management/policy.test.mjs',
    'packages/util/deque/README.i18n.yaml']
  const paths = metadata.flatMap(file => ['--path', file])
  const plan = list('--profile', 'pr', ...paths)
  assert.equal(plan.policy, true)
  assert.deepEqual(plan.lanes.unit.files, [])
  assert.deepEqual(plan.lanes.web.files, [])
  const mixed = list('--profile', 'pr', ...paths, '--path', 'pnpm-lock.yaml')
  for (const lane of Object.values(mixed.lanes)) assert.equal(lane.files.length, lane.total)
  const full = list('--profile', 'full', '--path', '.gitignore')
  assert.ok(full.self && full.policy)
  for (const lane of Object.values(full.lanes)) assert.equal(lane.files.length, lane.total)
  assert.throws(() => list('--profile', 'typo'))
})

test('PR sampling retains owners, explicit tests and their importers while reducing consumer fan-out', () => {
  const paths = ['--path', 'packages/util/deque/src/index.ts', '--path', 'packages/experimental/forge-gitlab/tests/status.spec.ts',
    '--path', 'apps/web/tests/preview-boot.e2e.ts']
  const { unit, web } = list('--profile', 'pr', ...paths).lanes
  assert.ok(unit.files.includes('packages/util/deque/tests/deque.spec.ts'))
  for (const file of ['status', 'plugin', 'provider']) {
    assert.ok(unit.files.includes('packages/experimental/forge-gitlab/tests/' + file + '.spec.ts'))
  }
  assert.ok(web.files.includes('apps/web/tests/preview-boot.e2e.ts'))
  assert.ok(web.files.includes('apps/web/tests/composer-shortcuts.e2e.ts'))
  assert.ok(unit.deferred > 0 && web.deferred > 0)
  const affected = list(...paths).lanes
  for (const [name, lane] of Object.entries({ unit, web })) {
    assert.equal(lane.files.length + lane.deferred, affected[name].files.length)
  }
})

test('a removed source keeps the complete affected scope even with mixed metadata', () => {
  const paths = ['--path', '.gitignore', '--path', 'packages/util/deque/src/no-longer-present.ts']
  assert.deepEqual(list('--profile', 'pr', ...paths).lanes, list(...paths).lanes)
})
