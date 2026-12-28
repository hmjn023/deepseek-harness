import { defineConfig } from 'tsdown'
import { bundleConcurrency } from './scripts/tsdown-concurrency.ts'
import { decoratorPlugin } from './packages/typert/generator/lib/types/tsdown-plugin.js'
import { nativeDecorators } from './scripts/tsdown-decorators.ts'
import { tsdownWorkspace } from './scripts/tsdown-selection.ts'

function isBuildFaceClient(value: unknown): boolean {
  if (value === undefined || value === 'host') return false
  if (value === 'client') return true
  throw new Error(`tsdown: --env.DSH_BUILD_FACE must be host or client, received ${String(value)}`)
}

/**
 * The ordinary workspace build consumes JavaScript emitted by the Host
 * TypeScript project after source-only Typert generation. The Client pass selects packages that
 * declare a browser bundle and lets their package-local configs emit both
 * their Node loader entry and browser artifact. `apps/desktop` bundles after
 * this pass (root package.json `build:lib:host`): its main bundle inlines
 * workspace devDependencies from their lib/ output, and tsdown builds
 * workspace members concurrently without ordering them.
 */
export default defineConfig(({ env }) => {
  const client = isBuildFaceClient(env?.DSH_BUILD_FACE)
  const decorators = nativeDecorators()
  return {
    hooks: bundleConcurrency(),
    workspace: tsdownWorkspace(import.meta.dirname, client, process.env.DSH_BUILD_DIRS),
    entry: client ? '' : ['lib/types/{index,startup}.js'],
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
    plugins: client ? [] : [{ ...decoratorPlugin(decorators), buildEnd: decorators.close }],
  }
})
