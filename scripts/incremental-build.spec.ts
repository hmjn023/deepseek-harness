import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { API } from 'tsrs/sync'
import { expect, it, onTestFinished } from 'vitest'
import { libraryBuildSteps } from './compile-referenced-projects.ts'
import { incrementalBuild, narrowGates } from './incremental-build.ts'
import type { Gate } from './run-gates.ts'

const empty = { 'host-typert': [], 'host-bundle': [], 'client-bundle': [] }
const owner = 'packages/test/widget'
const client = owner + '/src/client/index.ts'
const host = owner + '/src/index.ts'
const web = 'apps/web/src/main.ts'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-incremental-'))
  onTestFinished(() => { rmSync(root, { force: true, recursive: true }) })
  execFileSync('git', ['init', '--quiet'], { cwd: root })
  function write(path: string, content: string) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  write('.gitignore', 'apps/web/dist/\n.env.local\nlib/\n.dsh-build/\n')
  write('pnpm-workspace.yaml', 'packages: ["packages/*/*"]')
  write(owner + '/package.json', '{"name":"widget","exports":{"./typert":"./lib/typert.host.js"}}')
  write(owner + '/tsconfig.host.json', '{"files":["src/index.ts"]}')
  write(owner + '/tsconfig.client.json', '{"files":["src/client/index.ts"]}')
  write(owner + '/tsdown.config.ts', 'export default { entry: "index.js" }')
  write(owner + '/lib/index.js', 'initial')
  write('apps/web/dist/index.html', 'shell')
  write('apps/web/dist/assets/main.js', 'main')
  write(web, 'original')
  write(client, 'process.env.DSH_CLIENT_GIT_DIRTY')
  write(host, 'export {}')
  mkdirSync(join(root, '.dsh-build'))
  const start = (env = {}) => incrementalBuild(root, 'compiler', env)
  return { root, start, write }
}

it('borrows one compiler across ambient, split and aggregate planning and records after disposal', async () => {
  const { root, start, write } = fixture()
  for (const face of ['host', 'client']) {
    write(`tsconfig.${face}.json`, JSON.stringify({
      compilerOptions: { noEmit: true }, files: [], references: [{ path: owner + '/tsconfig.' + face + '.json' }],
    }))
  }
  ;(await start()).record()
  write(client, 'export declare const value: number')
  async function plan() {
    using api = new API({ cwd: root, collectTiming: true })
    const edit = await incrementalBuild(root, 'compiler', {}, api)
    expect(edit.selection).toEqual({ ...empty, 'client-bundle': [owner] })
    // Assert operations on this session, independently of their elapsed time.
    const split = api.getTimingInfo()
    expect(split.totals.sourceFilesFetched).toBeGreaterThan(0)
    expect(split.recentRequests.filter(r => r.method === 'parseConfigFile')).toHaveLength(2)
    api.resetTimingInfo()
    libraryBuildSteps(root, 'tsrs', 'all', 'checked', api)
    expect(api.getTimingInfo().recentRequests.filter(r => r.method === 'parseConfigFile')).toHaveLength(2)
    return edit.record
  }
  const record = await plan()
  record()
  expect((await start()).selection).toEqual({ ...empty, reuseDesktop: true, reuseWeb: true })
})

it('runs only browser bundles for split browser edits, including a new dirty badge', async () => {
  const { start, write } = fixture()
  const initial = await start()
  expect(initial.selection).toBeUndefined()
  initial.record()
  write(web, 'modified')
  const browser = await start()
  expect(browser.selection).toEqual({ ...empty, reuseDesktop: true })
  browser.record()
  const badge = await start({ DSH_CLIENT_GIT_DIRTY: 'true' })
  expect(badge.selection).toEqual({ ...empty, 'client-bundle': [owner] })
  badge.record()
  write(client, 'modified')
  const edit = await start({ DSH_CLIENT_GIT_DIRTY: 'true' })
  expect(edit.selection).toEqual({ ...empty, 'client-bundle': [owner] })
  edit.record()
  write(host, 'export const changed = true')
  expect((await start({ DSH_CLIENT_GIT_DIRTY: 'true' })).selection).toEqual({
    'host-typert': ['widget'], 'host-bundle': [owner], 'client-bundle': [owner],
  })
})

it('narrows ordinary edits beside an ambient module and invalidates on a declaration change', async () => {
  const { start, write } = fixture()
  const declaration = 'declare module "shared" { interface Extension { value: string } }'
  write(host, declaration + '\nexport const count = 1')
  ;(await start()).record()
  write(host, declaration + '\nexport const count = 2')
  const local = await start()
  expect(local.selection?.['host-typert']).toEqual(['widget'])
  local.record()
  write(host, declaration.replace('string', 'number') + '\nexport const count = 2')
  expect((await start()).selection).toBeUndefined()
})

it('regenerates unrelated projection readers when a local or imported augmentation payload changes', async () => {
  const { start, write } = fixture()
  const goal = 'packages/goal/goal'
  const payload = 'packages/goal/payload'
  const controller = 'packages/session/session-controller'
  write(controller + '/package.json', '{"name":"controller","exports":{"./typert":"./lib/typert.host.js"}}')
  write(goal + '/package.json', '{"name":"goal","dependencies":{"payload":"*"}}')
  write(payload + '/package.json', '{"name":"payload"}')
  write(payload + '/src/index.ts', 'export interface GoalSnapshot { title: string }')
  const source = `import type { GoalSnapshot } from 'payload'
export interface GoalProjection { goal: GoalSnapshot }
declare module "shared" { interface SessionProjectionMap { goal: GoalProjection | null } }`
  write(goal + '/src/types.ts', source)
  write(goal + '/src/service.ts', 'export function count(): number { return 1 }')
  ;(await start()).record()
  write(host, 'export const changed = true')
  const unrelated = await start()
  expect(unrelated.selection?.['host-typert']).toEqual(['widget'])
  unrelated.record()
  write(goal + '/src/service.ts', 'export function count(): number { return 2 }')
  const implementation = await start()
  expect(implementation.selection?.['host-bundle']).toEqual([goal])
  implementation.record()
  write(goal + '/src/types.ts', source.replace('goal: GoalSnapshot', 'goal: GoalSnapshot; extra?: string'))
  const local = await start()
  expect(local.selection).toBeUndefined()
  local.record()
  write(payload + '/src/index.ts', 'export interface GoalSnapshot { title: string; value?: number }')
  expect((await start()).selection).toBeUndefined()
})

it('discards text-only augmentation checkpoints before caching a new baseline', async () => {
  const { start, write, root } = fixture()
  const source = 'export interface Payload { key: string }\ndeclare module "shared" { interface Extension { value: Payload } }'
  write(host, source)
  ;(await start()).record()
  const path = '.dsh-build/incremental.json'
  const old = JSON.parse(readFileSync(join(root, path), 'utf8'))
  delete old.inputs.signatures
  old.inputs.ambient[host] = old.inputs.ambient[host].hash
  write(path, JSON.stringify(old))
  const migrated = await start()
  expect(migrated.selection).toBeUndefined()
  migrated.record()
  const unchanged = await start()
  expect(unchanged.selection?.['host-typert']).toEqual([])
  unchanged.record()
  write(host, source.replace('key: string', 'key: number'))
  expect((await start()).selection).toBeUndefined()
})

it('keeps a browser path in the Host graph when a split config has invalid options', async () => {
  const { start, write } = fixture()
  write(owner + '/tsconfig.host.json', '{"compilerOptions":{"target":"invalid"},"files":["src/index.ts"]}')
  ;(await start()).record()
  write(client, 'export const changed = true')
  expect((await start()).selection?.['host-typert']).toEqual(['widget'])
})

it('never reuses interrupted builds, concurrent edits or different client profiles', async () => {
  const { start, write } = fixture()
  const initial = await start()
  write(web, 'while running')
  initial.record()
  const retry = await start()
  expect(retry.selection).toBeUndefined()
  retry.record()
  expect((await start()).selection).toEqual({ ...empty, reuseDesktop: true, reuseWeb: true })
  const interrupted = await start()
  expect(interrupted.selection).toBeUndefined()
  interrupted.record()
  expect((await start({ DSH_CLIENT_VERSION: 'other' })).selection).toBeUndefined()
})

it.each([
  [owner + '/lib/index.js', 'tampered'],
  [owner + '/src/new.ts', 'new'],
  ['pnpm-lock.yaml', 'changed'],
  [host, 'declare module "shared" {}'],
])('falls back to all gates when %s invalidates reuse', async (path, value) => {
  const { start, write } = fixture()
  ;(await start()).record()
  write(path, value)
  expect((await start()).selection).toBeUndefined()
})

it('rewires dependencies across omitted gates and clears inherited restrictions', () => {
  const ids = ['host-typert', 'host-src', 'host-bundle', 'desktop-bundle', 'client-src', 'client-bundle', 'web']
  const gates: Gate[] = ids.map((id, i) => ({
    id, label: id, command: id, displayCommand: id, args: [], needs: ids.slice(Math.max(i - 1, 0), i), env: { DSH_BUILD_DIRS: 'bad' },
  }))
  expect(narrowGates(gates, empty).map(gate => [gate.id, gate.needs])).toEqual([
    ['host-src', []], ['desktop-bundle', ['host-src']], ['client-src', ['desktop-bundle']], ['web', ['client-src']],
  ])
  const reused = narrowGates(gates, { ...empty, reuseDesktop: true, reuseWeb: true })
  expect(reused.map(gate => [gate.id, gate.needs])).toEqual([['host-src', []], ['client-src', ['host-src']]])
  expect(narrowGates(gates).every(gate => gate.env?.DSH_BUILD_DIRS === undefined)).toBe(true)
  const scoped = narrowGates(gates, { ...empty, 'host-typert': ['a', 'b'], 'host-bundle': [owner] })
  expect(scoped[0]?.args).toEqual(['--package', 'a', '--package', 'b'])
  expect(scoped[2]?.env?.DSH_BUILD_DIRS).toBe(JSON.stringify([owner]))
})

it('rebuilds the Web shell on an asset edit and both shells on ignored dotenv changes', async () => {
  const { start, write } = fixture()
  const initial = await start()
  initial.record()
  write('apps/web/dist/assets/main.js', 'modified')
  const damaged = await start()
  expect(damaged.selection).toEqual({ ...empty, reuseDesktop: true })
  write('apps/web/dist/assets/main.js', 'main')
  damaged.record()
  write('apps/web/.env.local', 'VITE_TITLE=updated')
  expect((await start()).selection).toEqual(empty)
})
