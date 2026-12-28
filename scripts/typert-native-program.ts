/** Native compiler session serving discovery and source-only Host generation. */
import { dirname } from 'node:path'
import type ts from 'typescript'
import type { API, ModuleResolver, RawCompilerOptions } from 'typescript7/sync'
import type { SourceFile } from 'typescript7/ast'
import type { HostCompiler } from '../packages/typert/generator/src/compiler/runtime.ts'
import { nativeChecker } from './typert-native-checker.ts'
import { adaptSourceFile, nativeSyntax } from './typert-native-syntax.ts'

/**
 * @param api - caller-owned synchronous compiler connection.
 * @returns compiler services valid until the connection closes.
 */
export function nativeProgram(api: API): HostCompiler {
  type Cache = Map<string, ReturnType<ModuleResolver['resolveModuleName']>>
  const resolvers = new WeakMap<ts.CompilerOptions, { resolver: ModuleResolver; cache: Cache }>()
  function resolverFor(options: ts.CompilerOptions) {
    const entry = resolvers.get(options)
    if (entry) return entry
    const resolver = api.createModuleResolver(options as unknown as RawCompilerOptions)
    const next = { resolver, cache: new Map<string, ReturnType<ModuleResolver['resolveModuleName']>>() }
    resolvers.set(options, next)
    return next
  }
  const syntax = Object.assign(nativeSyntax(api), {
    sys: { getCurrentDirectory: process.cwd, useCaseSensitiveFileNames: true },
    createModuleResolutionCache: () => undefined,
    resolveModuleName(specifier: string, from: string, options: ts.CompilerOptions) {
      const { resolver, cache } = resolverFor(options)
      const key = dirname(from) + '\0' + specifier
      const hit = cache.get(key)
      if (hit) return hit
      const result = resolver.resolveModuleName(specifier, dirname(from))
      cache.set(key, result)
      return result
    },
  })
  return {
    syntax,
    config(path) {
      // parseConfigFile reports option diagnostics but may omit JSON syntax errors.
      const [raw, parsed] = api.batch(api.readConfigFile.gen(path), api.parseConfigFile.gen(path))
      if (raw.error) throw new Error(path + ': ' + raw.error.text)
      if (parsed.errors?.length) throw new Error(path + ': ' + JSON.stringify(parsed.errors))
      return parsed as unknown as ts.ParsedCommandLine
    },
    imports(file) {
      const native = file as unknown as SourceFile
      const references = native.imports.flatMap(node => 'text' in node && typeof node.text === 'string'
        ? [{ fileName: node.text, pos: node.pos, end: node.end }] : [])
      // TS7 omits CommonJS calls from the import list of some TypeScript files.
      if (file.text.includes('require')) {
        const visit = (node: ts.Node): void => {
          if (syntax.isCallExpression(node) && syntax.isIdentifier(node.expression) && node.expression.text === 'require') {
            const arg = node.arguments[0]
            if (arg && syntax.isStringLiteralLike(arg) && !references.some(ref => ref.pos === arg.pos)) {
              references.push({ fileName: arg.text, pos: arg.pos, end: arg.end })
            }
          }
          syntax.forEachChild(node, visit)
        }
        visit(file)
      }
      return references
    },
    open(roots, options) {
      const snapshot = api.createSnapshot({ createPrograms: [{
        rootFiles: roots, compilerOptions: options as unknown as RawCompilerOptions,
      }] })
      const project = snapshot.getProjects()[0]
      if (!project) throw new Error('No native project for Typert')
      const checker = nativeChecker(project, api, syntax)
      const files = new Map<string, ts.SourceFile>()
      const program = project.program
      const paths = program.getSourceFileNames().filter(path => !path.includes('/node_modules/'))
      for (let start = 0; start < paths.length; start += 32) {
        const slice = paths.slice(start, start + 32)
        for (const file of api.batch(...slice.map(path => program.getSourceFile.gen(path)))) {
          if (!file) throw new Error('Missing native source file')
          files.set(file.fileName, adaptSourceFile(file))
        }
      }
      const { resolver, cache } = resolverFor(options)
      const pending = new Map<string, [string, string]>()
      for (const file of files.values()) {
        const directory = dirname(file.fileName)
        for (const { fileName } of this.imports(file)) {
          pending.set(directory + '\0' + fileName, [fileName, directory])
        }
      }
      const entries = [...pending]
      for (let start = 0; start < entries.length; start += 128) {
        const batch = entries.slice(start, start + 128)
        const responses = api.batch(...batch.map(([, args]) => resolver.resolveModuleName.gen(...args)))
        batch.forEach(([key], index) => {
          const response = responses[index]
          if (!response) throw new Error('Incomplete module resolution batch')
          cache.set(key, response)
        })
      }
      return {
        host: {} as ts.CompilerHost,
        program: {
          getSourceFiles: () => [...files.values()],
          getSourceFile: (path: string) => files.get(path),
          getTypeChecker: () => checker,
          getCompilerOptions: () => options,
        } as unknown as ts.Program,
      }
    },
  }
}
