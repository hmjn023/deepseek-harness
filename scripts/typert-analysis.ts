/** Select a single compiler for Host syntax, semantic analysis and declaration printing. */
import { createRequire } from 'node:module'
import type { API } from 'typescript7/sync'
import { API as RustAPI } from 'tsrs/sync'
import { WorkspaceTypertGenerator } from '../packages/typert/generator/src/workspace.ts'
import { typertContributors } from './typert-contributors.ts'
import { WORKSPACE_TYPERT_FACES } from './typert-faces.ts'
import { withHostCompiler } from '../packages/typert/generator/src/compiler/runtime.ts'
import { nativeProgram } from './typert-native-program.ts'

export type TypertBackend = 'ts6' | 'ts6-stable' | 'tsgo' | 'tsrs'

/**
 * @param value - DSH_TYPERT_BACKEND supplied by the build.
 * @returns The selected engine, defaulting to tsrs.
 * @throws When an unrecognized backend was explicitly requested.
 */
export function typertBackend(value?: string): TypertBackend {
  if (value === undefined || value === 'tsrs') return 'tsrs'
  if (value === 'ts6-stable' || value === 'tsgo' || value === 'ts6') return value
  throw new Error('Invalid DSH_TYPERT_BACKEND (expected tsrs/tsgo/ts6/ts6-stable)')
}

/**
 * Analyze all Host declarations and emit only the requested packages.
 * @param root - workspace root
 * @param backend - semantic engine for this pass
 * @param packages - exact package names, defaulting to all current publishers
 * @returns compiler-independent model and validated artifacts before any disk writes
 */
export function analyzeTypert(root: string, backend: TypertBackend, packages?: readonly string[]) {
  const generator = new WorkspaceTypertGenerator(root, {
    checkDiagnostics: false, rejectBuildOutputs: true, stableTypeOrdering: backend === 'ts6-stable',
  })
  const selected = packages ?? [...typertContributors(root)].filter(([, owner]) => owner.publishes).map(([name]) => name)
  if (backend === 'ts6' || backend === 'ts6-stable') return generator.generateWithModel(selected, WORKSPACE_TYPERT_FACES)
  // The two SDKs expose the same protocol but declare separate nominal classes.
  const engine = backend === 'tsgo' ? (createRequire(import.meta.url)('typescript7/sync') as typeof import('typescript7/sync')).API : RustAPI
  const api = new engine({ cwd: root }) as unknown as API
  try {
    return withHostCompiler(nativeProgram(api), () => generator.generateWithModel(selected, WORKSPACE_TYPERT_FACES))
  } finally {
    api.close()
  }
}
