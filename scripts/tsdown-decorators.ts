/** Standard decorator lowering for workspace source dependencies in Host bundles. */
import { createRequire } from 'node:module'

const load = createRequire(import.meta.url)

/**
 * Share the native compiler across synchronous transforms until a bundle scan
 * finishes. Overlapping bundles can reopen it on demand after another scan ends.
 * @returns a lazy decorator compiler with idempotent cleanup for Rolldown buildEnd.
 */
export function nativeDecorators() {
  let compiler: import('tsrs/sync').API | undefined
  function close(): void {
    const active = compiler
    compiler = undefined
    active?.close()
  }
  return {
    close,
    [Symbol.dispose]: close,
    transpile(code: string, file: string) {
      const { API, JsxEmit, ModuleKind, ScriptTarget } = load('tsrs/sync') as typeof import('tsrs/sync')
      compiler ??= new API()
      const { outputText, sourceMapText } = compiler.transpileModule(code, {
        fileName: file,
        compilerOptions: {
          target: ScriptTarget.ES2024,
          module: ModuleKind.ESNext,
          ...(file.endsWith('x') ? { jsx: JsxEmit.ReactJSX } : {}),
          sourceMap: true,
        },
      })
      // Native maps omit the empty source root emitted by the standalone plugin.
      if (sourceMapText === undefined) return { outputText }
      const { version, file: output, ...map } = JSON.parse(sourceMapText) as Record<string, unknown>
      return { outputText, sourceMapText: JSON.stringify({ version, file: output, sourceRoot: '', ...map }) }
    },
  }
}
