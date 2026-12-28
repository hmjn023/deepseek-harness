/** Check build entry points in a process with an empty module cache. */
import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'

it('plans both faces and loads the watch and bundle transforms without TypeScript 6', () => {
  const script = `
    import { registerHooks } from 'node:module'
    import assert from 'node:assert/strict'
    registerHooks({
      load(url, context, next) {
        if (url.includes('/node_modules/typescript/lib/')) throw new Error('Legacy compiler loaded: ' + url)
        return next(url, context)
      },
    })
    await import('./scripts/build.ts')
    await import('./scripts/dev-web.ts')
    const { referencedProjectsArgs } = await import('./scripts/compile-referenced-projects.ts')
    for (const face of ['host', 'client']) {
      assert(referencedProjectsArgs(process.cwd(), face).length > 1)
    }
    const { buildImpacts } = await import('./scripts/build-impact.ts')
    assert(buildImpacts(process.cwd()).host.packages.length > 0)
    const { restoreModuleUrls } = await import('./packages/experimental/inspector/scripts/devtools/source.ts')
    assert(!restoreModuleUrls('a.ts', 'export default import.meta.url').includes('import.meta'))
    const { decoratorPlugin } = await import('./packages/typert/generator/src/tsdown-plugin.ts')
    const { nativeDecorators } = await import('./scripts/tsdown-decorators.ts')
    using decorators = nativeDecorators()
    const result = decoratorPlugin(decorators).transform.handler('@sealed\\nclass Example {}', 'example.ts')
    assert(result.code.includes('__esDecorate'))
    await assert.rejects(import('typescript'), /Legacy compiler loaded/)
    console.log('native build ready')
  `
  const output = execFileSync(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '-e', script], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 45_000,
  })
  expect(output.trim()).toBe('native build ready')
}, 60_000)
