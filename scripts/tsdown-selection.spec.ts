import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'tsdown'
import { bundleConcurrency } from './tsdown-concurrency.ts'
import { expect, it, onTestFinished } from 'vitest'
import { tsdownWorkspace } from './tsdown-selection.ts'

const root = join(import.meta.dirname, '..')

it('preserves full discovery and the separate desktop build', () => {
  const host = tsdownWorkspace(root, false, undefined)
  expect(host).toEqual([...tsdownWorkspace(root, true, undefined), 'apps/desktop-host'])
  expect(host).toContain('apps/cli')
  expect(host).not.toContain('apps/desktop')
  const dirs = ['vendor/im/core', 'vendor/cordis', 'apps/desktop-host', 'packages/util/atomic-write']
  expect(tsdownWorkspace(root, false, JSON.stringify([...dirs, ...dirs]))).toEqual(host.filter(dir => dirs.includes(dir)))
})

it('rejects malformed, empty, unknown and ineligible selections without widening the build', () => {
  for (const value of ['', '{}', '[]', '[null]', '["apps/cli","packages/*/*"]', '["../apps/cli"]', '["apps/desktop"]']) {
    expect(() => tsdownWorkspace(root, false, value)).toThrow('DSH_BUILD_DIRS')
  }
  for (const dir of ['apps/desktop-host', 'packages/util/atomic-write']) {
    expect(() => tsdownWorkspace(root, true, JSON.stringify([dir]))).toThrow(dir)
  }
})

it('loads all selected local entries for each face without loading other configs', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-tsdown-selection-'))
  onTestFinished(() => rm(cwd, { recursive: true, force: true }))
  const selected = 'packages/group/selected'
  for (const name of ['selected', 'other']) {
    const dir = join(cwd, 'packages/group', name)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name, type: 'module' }))
  }
  await writeFile(join(cwd, 'packages/group/other/tsdown.config.ts'), 'throw new Error("unselected config loaded")')
  await writeFile(join(cwd, selected, 'tsdown.config.ts'), `
    export default ({ env }) => (env.DSH_BUILD_FACE === 'client' ? ['browser', 'loader'] : ['worker'])
      .map(name => ({ name, entry: ['entry.js'] }))
  `)
  await writeFile(join(cwd, selected, 'entry.js'), 'export const value = 1')
  for (const face of ['host', 'client']) {
    let active = 0
    let completed = 0
    const bundles = (await build({
      // One slot must still allow sibling configs to finish in one workspace.
      hooks: bundleConcurrency(1),
      plugins: [{
        name: 'check-bundle-limit',
        buildStart() { expect(++active).toBe(1) },
        closeBundle() { active--; completed++ },
      }],
      cwd, configLoader: 'native', env: { DSH_BUILD_FACE: face }, write: false, dts: false, logLevel: 'silent',
      workspace: tsdownWorkspace(cwd, face === 'client', JSON.stringify([selected])),
    })).bundles
    expect(completed).toBe(bundles.length)
    expect(bundles.map(bundle => bundle.config.name).sort()).toEqual(face === 'client' ? ['browser', 'loader'] : ['worker'])
  }
})
