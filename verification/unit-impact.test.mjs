import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { unitImpact, unitTestGlobs } from './unit-impact.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'unit-impact-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function write(file, text = '') {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), text)
    return file
  }
  function pkg(dir, name, deps = {}) {
    write(dir + '/package.json', JSON.stringify({ name, ...deps }))
    return write(dir + '/tests/main.spec.ts')
  }
  pkg('packages/core/other', 'other')
  return { root, write, pkg }
}

test('selection matches the Vitest root include list before platform exclusions', () => {
  const config = readFileSync(new URL('../vitest.config.ts', import.meta.url), 'utf8')
  const includes = config.split('const testIncludes = [')[1].split('\n]')[0]
  assert.deepEqual([...includes.matchAll(/^\s*'([^']+)'/gm)].map(match => match[1]), unitTestGlobs)
})

test('isolates changed specs, honors empty scope and leaves non-unit inputs to their lanes', async t => {
  const { root, write } = fixture(t)
  const spec = write('apps/web/tests/a.client.spec.tsx')
  write('vendor/im/bot/tests/nested/a.spec.ts')
  write('website/tests/page.spec.ts')
  write('apps/web/tests/a.snapshot.ts')
  write('scripts/node_modules/fixture/example.spec.ts')
  const result = await unitImpact(root, [spec.replaceAll('/', '\\'), spec, 'verification/test.mjs'])
  assert.equal(result.total, 4)
  assert.deepEqual(result.files, [spec])
  assert.deepEqual((await unitImpact(root, ['docs/example.md', 'verification/cli.mjs', 'README.md'])).files, [])
  assert.deepEqual((await unitImpact(root, [])).files, [])
})

test('tracks runtime cycles, dev consumers, script imports and a deleted source across workspaces', async t => {
  const { root, pkg, write } = fixture(t)
  const base = pkg('vendor/im/bot', 'bot')
  const lib = pkg('packages/core/lib', '@test/lib', { optionalDependencies: { bot: '*' }, peerDependencies: { view: '*' } })
  const view = pkg('packages/client/view', 'view', { dependencies: { '@test/lib': '*' } })
  const web = pkg('apps/web', 'web', { devDependencies: { view: '*' } })
  write('scripts/wrapper.ts', "import '@test/lib/client'")
  const script = write('scripts/check.spec.ts', "import './wrapper.ts'")
  const result = await unitImpact(root, ['vendor/im/bot/src/removed.ts'])
  assert.deepEqual(result.files, [base, lib, view, web, script].sort())
})

test('follows relative script references and handles shared configuration or missing owners conservatively', async t => {
  const { root, write } = fixture(t)
  write('scripts/base.ts')
  write('scripts/path/entry.ts', "export * from '../base.ts'")
  const unit = write('packages/core/other/tests/script.spec.ts', "import '../../../../scripts/path/entry.ts'")
  const script = write('scripts/base.spec.ts', "import('./path/entry.ts')")
  assert.deepEqual((await unitImpact(root, ['scripts/base.ts'])).files, [unit, script])
  write('vitest.config.ts', "import './scripts/path/entry.ts'")
  for (const file of ['scripts/base.ts', 'scripts/unknown.ts', 'packages/gone/pkg/src/a.ts', 'pnpm-lock.yaml']) {
    const result = await unitImpact(root, [file])
    assert.equal(result.files.length, 3, file)
  }
})

test('browser fixtures only select units that reference them', async t => {
  const { root, write } = fixture(t)
  const browser = write('apps/web/tests/click.e2e.ts')
  const data = write('apps/web/tests/data.json', '[]')
  write('apps/web/tests/helper.ts', "import data from './data.json'")
  const unit = write('apps/web/tests/click.spec.ts', "import './helper.ts'")
  assert.deepEqual((await unitImpact(root, [browser])).files, [])
  assert.deepEqual((await unitImpact(root, [data])).files, [unit])
})
