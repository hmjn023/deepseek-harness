/** Standard decorator lowering for workspace source dependencies in Host bundles. */
import { API, JsxEmit, ModuleKind, ScriptTarget } from 'tsrs/sync'

/** Open a native session only when a decorated TypeScript dependency reaches the transform. */
export const nativeDecorators = {
  transpile(code: string, file: string) {
    using compiler = new API()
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
