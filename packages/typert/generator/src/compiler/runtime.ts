/** Synchronous compiler operations for one model extraction. */
import { createRequire } from 'node:module'
import type ts from 'typescript'

const load = createRequire(import.meta.url)

/**
 * Load the compiler lazily so native analyses can run without TypeScript 6.
 * @returns The TypeScript 6 module cached by Node.
 */
export function legacySyntax(): typeof ts {
  return load('typescript') as typeof ts
}

/** Lazy TypeScript 6 syntax for standalone tools and non-native analyzers. */
export const syntax = new Proxy({} as typeof ts, {
  get(_target, property) {
    return Reflect.get(legacySyntax(), property)
  },
})

/** Operations provided by the native Host compiler for a single synchronous pass. */
export interface HostCompiler {
  syntax: typeof ts
  config(path: string): ts.ParsedCommandLine
  open(roots: string[], options: ts.CompilerOptions): { host: ts.CompilerHost; program: ts.Program }
  imports(file: ts.SourceFile): readonly ts.FileReference[]
}
