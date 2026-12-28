/** Synchronous compiler operations for one model extraction. */
import { createRequire } from 'node:module'
import type ts from 'typescript'

const load = createRequire(import.meta.url)
let legacy: typeof ts | undefined
const lazy = new Proxy({} as typeof ts, {
  get(_target, property) {
    legacy ??= load('typescript') as typeof ts
    return Reflect.get(legacy, property)
  },
})

/** Syntax functions must always match the node kinds of the current program. */
export let syntax = lazy

/** Operations provided by the native Host compiler for a single synchronous pass. */
export interface HostCompiler {
  syntax: typeof ts
  config(path: string): ts.ParsedCommandLine
  open(roots: string[], options: ts.CompilerOptions): { host: ts.CompilerHost; program: ts.Program }
  imports(file: ts.SourceFile): readonly ts.FileReference[]
}

/** Active only during native Host generation. */
export let nativeHost: HostCompiler | undefined

/**
 * Scope compiler state to the synchronous generator, including contributor discovery.
 * @param compiler - one native session.
 * @param generate - synchronous extraction returning independent data.
 * @returns generated data.
 */
export function withHostCompiler<T>(compiler: HostCompiler, generate: () => T): T {
  const previous = nativeHost
  nativeHost = compiler
  syntax = compiler.syntax
  try {
    return generate()
  } finally {
    nativeHost = previous
    syntax = previous?.syntax ?? lazy
  }
}
