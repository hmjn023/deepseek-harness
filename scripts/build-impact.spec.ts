import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { API } from 'tsrs/sync'
import { expect, it, onTestFinished } from 'vitest'
import { buildImpacts } from './build-impact.ts'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'build-impact-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  function write(path: string, text: string) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  function pkg(dir: string, name: string, extra: Record<string, unknown> = {}, config?: string) {
    write(`${dir}/package.json`, JSON.stringify({ name, type: 'module', ...extra }))
    if (config) write(`${dir}/tsdown.config.ts`, `export default ${config}`)
  }
  return { root, write, pkg }
}

const both = '{ entry: ["lib/types/index.js"] }'
const clientOnly = '({ env }) => [{ entry: env.DSH_BUILD_FACE === "host" ? "" : "lib/types/client.js" }]'

it('selects workspace defaults, unconditional and face-specific entries with the same package roster', async () => {
  const { root, pkg } = fixture()
  pkg('vendor/base', 'base')
  pkg('vendor/im/bot', 'bot', {}, 'async ({ env }) => env.DSH_BUILD_FACE === "client" ? [] : { entry: "worker.js" }')
  pkg('apps/cli', 'cli', {}, both)
  pkg('apps/desktop-host', 'desktop-host', {}, both)
  pkg('apps/desktop', 'desktop', {}, both)
  pkg('packages/client/static', 'static', {}, clientOnly)
  pkg('packages/core/dual', 'dual', {}, '[{ entry: "" }, { entry: { other: "other.js" } }]')
  const { host, client } = buildImpacts(root)
  expect(await host.targets()).toEqual(['apps/cli', 'apps/desktop-host', 'packages/core/dual', 'vendor/base', 'vendor/im/bot'])
  expect(await client.targets()).toEqual(['apps/cli', 'packages/client/static', 'packages/core/dual'])
  expect(host.packages).toEqual([...new Set([...await host.targets(), ...await client.targets()])].sort())
  expect(client.packages).toEqual(host.packages)
  expect(await client.affected([])).toEqual([])
})

it('follows reverse runtime and project edges through non-emitting packages and cycles', async () => {
  const { root, pkg, write } = fixture()
  pkg('vendor/base', 'base')
  pkg('packages/core/store', 'store', { optionalDependencies: { base: '*' } })
  pkg('packages/core/adapter', 'adapter', { peerDependencies: { store: '*' } })
  pkg('packages/client/view', 'view', { dependencies: { panel: '*' } }, clientOnly)
  pkg('packages/client/panel', 'panel', { dependencies: { view: '*' } }, clientOnly)
  pkg('packages/core/other', 'other', {}, both)
  write('packages/client/view/tsconfig.client.json', `{
    // Project references include imports erased from JavaScript.
    "references": [{"path":"../../core/adapter/tsconfig.host.json"}],
  }`)
  const { host, client } = buildImpacts(root)
  const files = ['vendor\\base\\src\\feature.ts', 'vendor/base/src/deleted.ts']
  expect(host.dependents(files)).toEqual([
    'packages/client/panel', 'packages/client/view', 'packages/core/adapter', 'packages/core/store', 'vendor/base',
  ])
  expect(await host.affected(files)).toEqual(['packages/core/adapter', 'packages/core/store', 'vendor/base'])
  expect(await client.affected(files)).toEqual(['packages/client/panel', 'packages/client/view'])
  expect(await client.affected(['packages/client/panel'])).toEqual(['packages/client/panel', 'packages/client/view'])
})

it('tracks generated remote imports through devDependencies without pulling in test-only consumers', async () => {
  const { root, pkg, write } = fixture()
  pkg('packages/api/protocol', '@fixture/protocol')
  write('packages/api/protocol/tsconfig.json', '{}')
  pkg('packages/api/remote', '@fixture/remote')
  pkg('packages/test/support', '@fixture/support')
  pkg('packages/client/view', 'view', {
    devDependencies: { '@fixture/remote': 'workspace:*', '@fixture/support': 'workspace:*' },
  }, clientOnly)
  write('packages/client/view/tsconfig.json', '{"references":[{"path":"../../api/protocol"}]}')
  write('packages/client/view/src/client/index.ts', 'export { default } from "@fixture/remote/remote"')
  write('packages/client/view/tests/example.ts', 'import "@fixture/support"')
  const { client } = buildImpacts(root)
  expect(await client.affected(['packages/api/remote/src/index.ts'])).toEqual(['packages/client/view'])
  expect(await client.affected(['packages/api/remote/src/client/index.ts'], true)).toEqual([])
  expect(await client.affected(['packages/api/protocol/src/index.ts'])).toEqual(['packages/client/view'])
  expect(await client.affected(['packages/test/support/src/index.ts'])).toEqual([])
})

it('tracks module declarations, dynamic imports, re-exports and CommonJS calls but ignores embedded code', async () => {
  const { root, pkg, write } = fixture()
  pkg('packages/api/base', '@fixture/base')
  write('packages/api/base/tsconfig.json', '{}')
  const names = ['types', 'dynamic', 'common', 'ambient', 'augment', 'reexport', 'unused']
  for (const name of names) pkg('packages/api/' + name, '@fixture/' + name)
  pkg('packages/client/view', 'view', {
    devDependencies: Object.fromEntries(names.map(name => ['@fixture/' + name, 'workspace:*'])),
  }, clientOnly)
  write('packages/client/view/tsconfig.client.json', '{"references":[{"path":"../../api/base"}]}')
  write('packages/client/view/src/ambient.d.ts', 'declare module "@fixture/ambient" {}')
  write('packages/client/view/src/index.ts', `
    type Row = import('@fixture/types').Row
    export * as util from '@fixture/reexport'
    declare module '@fixture/augment' { interface Extra {} }
    const load = () => import('@fixture/dynamic')
    const common = require('@fixture/common')
    const script = "import '@fixture/unused'"
    // require('@fixture/unused')
  `)
  const { client } = buildImpacts(root)
  for (const name of names) {
    expect(await client.affected(['packages/api/' + name]), name).toEqual(name === 'unused' ? [] : ['packages/client/view'])
  }
})

it('keeps browser edges when the same package also provides a generated Remote', async () => {
  const { root, pkg, write } = fixture()
  pkg('packages/api/base', '@fixture/base')
  write('packages/api/base/tsconfig.json', '{}')
  pkg('packages/api/dual', '@fixture/dual')
  pkg('packages/client/view', 'view', { devDependencies: { '@fixture/dual': 'workspace:*' } }, clientOnly)
  write('packages/client/view/tsconfig.json', '{"references":[{"path":"../../api/base"}]}')
  write('packages/client/view/src/index.ts', 'import "@fixture/dual/remote"; import "@fixture/dual/client"')
  const { client } = buildImpacts(root)
  expect(await client.affected(['packages/api/dual/src/client/index.ts'], true)).toEqual(['packages/client/view'])
})

it('reuses a borrowed compiler across edits while distinguishing package names and subpaths', async () => {
  const { root, pkg, write } = fixture()
  pkg('packages/api/base', '@fixture/base')
  write('packages/api/base/tsconfig.json', '{}')
  pkg('packages/api/tool', '@fixture/tool')
  pkg('packages/client/view', 'view', { devDependencies: { '@fixture/tool': '*' } }, clientOnly)
  write('packages/client/view/tsconfig.json', '{"references":[{"path":"../../api/base"}]}')
  const file = 'packages/client/view/src/index.ts'
  using compiler = new API({ cwd: root })
  const inputs = ['packages/api/tool']
  write(file, 'import "@fixture/tool-extra"')
  expect(buildImpacts(root, compiler).host.dependents(inputs)).toEqual(inputs)
  write(file, 'require /* factory */ ("@fixture/tool/remote")')
  const { client } = buildImpacts(root, compiler)
  expect(await client.affected(inputs)).toEqual(['packages/client/view'])
  expect(await client.affected(inputs, true)).toEqual([])
  for (const callee of ['require?.', 'require!', '(require)', 'requi\\u0072e']) {
    write('packages/client/view/src/more.ts', callee + '("@fixture/tool\\x2fclient")')
    expect(await buildImpacts(root, compiler).client.affected(inputs, true), callee).toEqual(['packages/client/view'])
  }
})

it('covers the official preview catalog and falls back to the entire face for shared or removed owners', async () => {
  const { root, pkg, write } = fixture()
  write('packages/client/tsdown.client.ts', 'import { asset } from "./modules/src/assets.ts"')
  pkg('packages/client/modules', 'modules', {}, clientOnly)
  pkg('packages/client/ui-plugin-manager', 'manager', {}, both)
  pkg('packages/core/feature', 'feature')
  pkg('packages/core/feature-extra', 'more', {}, both)
  const { host, client } = buildImpacts(root)
  expect(await host.affected(['packages/core/feature/src/index.ts'])).toEqual(['packages/core/feature'])
  for (const file of ['docs/preview.svg', 'docs/preview.zh.svg', 'package.json']) {
    expect(await client.affected([`packages/core/feature/${file}`])).toEqual(['packages/client/ui-plugin-manager'])
  }
  expect(await client.affected(['packages/client/tsdown.client.ts'])).toEqual(await client.targets())
  expect(await client.affected(['packages/client/modules/src/assets.ts'])).toEqual(await client.targets())
  expect(await client.affected(['packages/client/modules/src/other.ts'])).toEqual(['packages/client/modules'])
  expect(await host.affected(['packages/core/removed/src/index.ts'])).toEqual(await host.targets())
})

it('rejects ambiguous package identity and broken project references instead of narrowing the graph', () => {
  const { root, pkg, write } = fixture()
  pkg('packages/core/a', 'one')
  pkg('packages/core/b', 'one')
  expect(() => buildImpacts(root)).toThrow(/duplicate workspace name/)
  pkg('packages/core/b', 'two')
  write('packages/core/a/tsconfig.json', '{"references":[')
  expect(() => buildImpacts(root)).toThrow(/tsconfig.json/)
})

it('leaves unrelated configuration factories unevaluated', async () => {
  const { root, pkg } = fixture()
  pkg('packages/core/a', 'a', {}, both)
  pkg('packages/core/b', 'b', {}, '() => { throw new Error("unrelated factory") }')
  const { host } = buildImpacts(root)
  expect(await host.affected(['packages/core/a/src/index.ts'])).toEqual(['packages/core/a'])
  await expect(host.targets()).rejects.toThrow('unrelated factory')
})
