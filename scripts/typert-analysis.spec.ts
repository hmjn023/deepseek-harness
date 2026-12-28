import { execFileSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { API } from 'typescript7/sync'
import { expect, it, onTestFinished } from 'vitest'
import { WorkspaceTypertGenerator } from '../packages/typert/generator/src/workspace.ts'
import { nativeProgram } from './typert-native-program.ts'
import { removeFixtureSafely } from './test-fixture-cleanup.ts'
import { analyzeTypert, typertBackend } from './typert-analysis.ts'
import { writeTypertWorkspace } from './typert-workspace.fixture.ts'

it('defaults to tsrs and rejects unknown engines', () => {
  expect(typertBackend()).toBe('tsrs')
  expect(typertBackend('ts6')).toBe('ts6')
  expect(typertBackend('ts6-stable')).toBe('ts6-stable')
  expect(typertBackend('tsgo')).toBe('tsgo')
  expect(typertBackend('tsrs')).toBe('tsrs')
  expect(() => typertBackend('native')).toThrow(/DSH_TYPERT_BACKEND/)
})

it.each(['tsgo', 'tsrs'] as const)('matches TS6 declarations and emission through %s', (backend) => {
  const root = mkdtempSync(join(tmpdir(), 'typert-native-'))
  onTestFinished(() => { removeFixtureSafely(root) })
  writeTypertWorkspace(root, [
    '// 型と宣言の位置 🧪',
    'export type State = "open" | "closed"',
    '/** @typert schema */',
    'export interface Payload { state: State; title?: string }',
  ].join('\n'))
  const reference = analyzeTypert(root, 'ts6')
  expect(reference.artifacts).toHaveLength(1)
  expect(analyzeTypert(root, backend)).toEqual(reference)
}, 30_000)

it.each(['tsgo', 'tsrs'] as const)('matches stable TS6 for a mapped Remote union through %s', (backend) => {
  const root = mkdtempSync(join(tmpdir(), 'typert-codec-'))
  onTestFinished(() => { removeFixtureSafely(root) })
  cpSync(join(import.meta.dirname, '../packages/typert/generator/tests/fixtures/remote-model'), root, { recursive: true })
  appendFileSync(join(root, 'packages/remote/src/types.ts'), `
    type Label = "zeta" | "alpha" | "beta"
    export interface CreateGoalRequest {
      action: { [K in Label]: { name: K; mode: "two" | "one" } }[Label]
    }
  `)
  const selected = ['@fixture/remote']
  const reference = analyzeTypert(root, 'ts6-stable', selected)
  expect(reference.artifacts).toHaveLength(1)
  expect(analyzeTypert(root, backend, selected)).toEqual(reference)
}, 30_000)

it.each(['tsgo', 'tsrs'] as const)('preserves inherited members and generic defaults through %s', (backend) => {
  const root = mkdtempSync(join(tmpdir(), 'typert-inherited-'))
  onTestFinished(() => { removeFixtureSafely(root) })
  writeTypertWorkspace(root, [
    'export interface Base<T = string> { title?: T }',
    '/** @typert schema */',
    'export interface Payload extends Base { id: number }',
  ].join('\n'))
  const reference = analyzeTypert(root, 'ts6')
  expect(reference.artifacts).toHaveLength(1)
  expect(analyzeTypert(root, backend)).toEqual(reference)
}, 30_000)

it('restores the compiler after a failed native pass', () => {
  const root = mkdtempSync(join(tmpdir(), 'typert-restore-'))
  onTestFinished(() => { removeFixtureSafely(root) })
  writeTypertWorkspace(root)
  const reference = analyzeTypert(root, 'ts6')
  appendFileSync(join(root, 'tsconfig.host.json'), 'invalid')
  expect(() => analyzeTypert(root, 'tsrs')).toThrow()
  writeTypertWorkspace(root)
  expect(analyzeTypert(root, 'ts6')).toEqual(reference)
}, 30_000)

it('runs the default Host generator without loading other compiler SDKs', () => {
  const root = mkdtempSync(join(tmpdir(), 'typert-standalone-'))
  onTestFinished(() => { removeFixtureSafely(root) })
  writeTypertWorkspace(root)
  // A new process has no TypeScript modules cached by the test runner.
  const script = `
    import { registerHooks } from 'node:module'
    registerHooks({
      resolve(name, context, next) {
        if (['typescript', 'typescript7'].includes(name.split('/')[0])) throw new Error('Unexpected dependency ' + name)
        return next(name, context)
      }
    })
    const { analyzeTypert, typertBackend } = await import('./typert-analysis.ts')
    const result = analyzeTypert(process.argv[1], typertBackend())
    console.log(result.artifacts.length)
  `
  const stdout = execFileSync(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '-e', script, root], {
    cwd: import.meta.dirname, encoding: 'utf8', timeout: 25_000,
  })
  expect(stdout.trim()).toBe('1')
}, 30_000)

it('keeps compiler sessions independent during a nested workspace analysis', () => {
  const root = mkdtempSync(join(tmpdir(), 'typert-nested-'))
  onTestFinished(() => { removeFixtureSafely(root) })
  writeTypertWorkspace(root)
  const expected = analyzeTypert(root, 'ts6')
  const api = new API({ cwd: root })
  try {
    const compiler = nativeProgram(api)
    let nested: typeof expected | undefined
    const generator = new WorkspaceTypertGenerator(root, {
      checkDiagnostics: false,
      rejectBuildOutputs: true,
      nativeHost: {
        ...compiler,
        open(roots, options) {
          nested = analyzeTypert(root, 'ts6')
          return compiler.open(roots, options)
        },
      },
    })
    expect(generator.generateWithModel(['@fixture/probe'], ['host'])).toEqual(expected)
    expect(nested).toEqual(expected)
  } finally {
    api.close()
  }
}, 30_000)
