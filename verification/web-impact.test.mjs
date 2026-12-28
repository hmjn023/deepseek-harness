import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { webImpact, webTestGlobs } from './web-impact.mjs'

const tests = 'apps/web/tests/'
const one = tests + 'one.e2e.ts'
const two = tests + 'two.snapshot.ts'
const third = tests + 'unrelated.e2e.ts'
const helper = 'packages/client/example/tests/helper.ts'

function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'web-impact-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [file, text] of Object.entries({ [one]: '', [two]: '', [third]: '', ...files })) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
  }
  return root
}

test('inventory follows the actual Web projects, including serial, sliced and package owners', async () => {
  const { default: config } = await import('../vitest.web.config.ts')
  const projects = config.test.projects
  assert.deepEqual(webTestGlobs, projects.find(p => p.test.name === 'web').test.include)
  const special = projects.filter(p => p.test.name !== 'web').flatMap(p => p.test.include)
  const plan = await webImpact(process.cwd(), ['vitest.web.config.ts'])
  assert.ok(special.every(path => plan.files.includes(path)))
  assert.ok(plan.files.includes('packages/experimental/inspector/tests/client-browser.e2e.ts'))
  assert.equal(plan.total, new Set(plan.files).size)
})

test('helper edits follow re-exports, dynamic imports and cycles across package tests', async t => {
  const root = fixture(t, {
    [one]: "import './barrel.ts'",
    [two]: "await import('./helper.ts')",
    [tests + 'barrel.ts']: "export * from './helper.ts'",
    [tests + 'helper.ts']: "import './barrel.ts'; import '../../../packages/client/example/tests/helper.ts'",
    [helper]: '',
  })
  assert.deepEqual((await webImpact(root, [helper, one])).files, [one, two])
  assert.deepEqual((await webImpact(root, [one])).files, [one])
})

test('snapshot directories and overlay paths map to their readers while unknown edits widen a mixed plan', async t => {
  const golden = tests + 'expected/one/ui.expected.md'
  const overlay = tests + 'example.overlay.yml'
  const root = fixture(t, {
    [one]: "new URL('./expected/one', import.meta.url)",
    [two]: "new URL('./example.overlay.yml', import.meta.url)",
    [golden]: '', [overlay]: '', 'apps/web/src/main.ts': '', 'vitest.shared.ts': '',
  })
  assert.deepEqual((await webImpact(root, [golden, overlay])).files, [one, two])
  for (const path of ['apps/web/src/main.ts', 'vitest.shared.ts', tests + 'deleted.ts']) {
    const plan = await webImpact(root, [one, path])
    assert.equal(plan.files.length, 3)
    assert.ok(plan.reasons.at(-1).includes(path))
  }
  const empty = await webImpact(root, ['verification/cli.mjs', 'docs/testing.md', 'packages/a/b/tests/a.spec.ts'])
  assert.deepEqual(empty.files, [])
})

test('optional features reach bundle consumers and the catalog while the shared Web graph stays broad', async t => {
  const source = 'packages/client/example/src/index.ts'
  const catalog = tests + 'catalog.e2e.ts'
  const root = fixture(t, {
    [one]: "new URL('../../../packages/experimental/feature-bundle', import.meta.url)",
    [two]: "import '@deepseek-ai/dsh-example'",
    [catalog]: "import '@deepseek-ai/dsh-official-bundles'",
    [source]: '',
    'packages/client/example/package.json': JSON.stringify({ name: '@deepseek-ai/dsh-example' }),
    'packages/experimental/feature-bundle/package.json': JSON.stringify({
      name: 'feature', dsh: { bundle: {} }, dependencies: { '@deepseek-ai/dsh-example': 'workspace:*' },
    }),
    'packages/bundle/web-app/package.json': JSON.stringify({ name: 'web' }),
  })
  assert.deepEqual((await webImpact(root, [source])).files, [catalog, one, two])
  writeFileSync(join(root, one), '')
  assert.equal((await webImpact(root, [source])).files.length, 4)
  writeFileSync(join(root, one), "import 'feature'")
  writeFileSync(join(root, 'packages/bundle/web-app/package.json'), JSON.stringify({ name: 'web', dependencies: { feature: '*' } }))
  const plan = await webImpact(root, [source])
  assert.equal(plan.files.length, 4)
})

test('a real Forge implementation edit selects the sliced panel and separate worktree integration', async () => {
  const plan = await webImpact(process.cwd(), ['packages/experimental/client-ui-forge/src/index.ts'])
  assert.ok(plan.files.includes(tests + 'forge-panel.e2e.ts'))
  assert.ok(plan.files.includes(tests + 'worktree-opt-in.e2e.ts'))
  assert.ok(plan.files.length < plan.total)
})
