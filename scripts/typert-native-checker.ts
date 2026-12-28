import type ts from 'typescript'
import type { API, Project, Symbol as NativeSymbol } from 'typescript7/sync'
import type { Node } from 'typescript7/ast'
import { nativeTypes } from './typert-native-types.ts'

/**
 * Adapt a single immutable project to the analyzer's queries. The checker accepts
 * native AST nodes directly. Only checker-owned values need a view.
 * @param project - project whose source files the analyzer visits
 * @param api - client owning the snapshot, used for batched symbol resolution
 * @param syntax - active native SDK syntax and flags, as exposed to the analyzer
 * @returns checker for the lifetime of this project
 */
export function nativeChecker(project: Project, api: API, syntax: typeof ts): ts.TypeChecker {
  // The analyzer sees the common TypeScript surface. This adapter receives
  // native nodes, so narrow using the predicates from their own SDK.
  const { isBlock, isModuleBlock, isSourceFile, isTypeReferenceNode } = syntax as unknown as typeof import('typescript7/ast')
  const checker = project.checker
  const types = nativeTypes(checker)
  const aliases = new WeakMap<NativeSymbol, NativeSymbol>()
  const merged = new WeakMap<NativeSymbol, NativeSymbol>()

  function remember(cache: WeakMap<NativeSymbol, NativeSymbol>, keys: NativeSymbol[], values: NativeSymbol[]) {
    for (const [index, symbol] of keys.entries()) {
      const result = values[index]
      if (!result) throw new Error('Missing native resolution for ' + symbol.name)
      cache.set(symbol, result)
    }
  }

  // collectExports resolves every export, including re-exports. Preserve the
  // original export and its name, and cache targets for subsequent queries.
  function exportsOf(module: NativeSymbol) {
    const symbols = checker.getExportsOfModule(module)
    const pending = symbols.filter(symbol => (symbol.flags & syntax.SymbolFlags.Alias) !== 0 && !aliases.has(symbol))
    const targets = api.batch(...pending.map(symbol => checker.getAliasedSymbol.gen(symbol)))
    remember(aliases, pending, targets)
    const unique = new Set(symbols.map(symbol => aliases.get(symbol) ?? symbol))
    const unresolved = [...unique].filter(symbol => !merged.has(symbol))
    const resolved = api.batch(...unresolved.map(symbol => checker.getMergedSymbol.gen(symbol)))
    remember(merged, unresolved, resolved)
    return symbols
  }

  // A boundary or declaration with several type references is visited one
  // name at a time. Ask the checker in one call, without scanning bodies or
  // merging distinct occurrences that happen to have the same text.
  const locations = new WeakMap<Node, NativeSymbol | undefined>()
  function symbolAt(node: Node) {
    if (locations.has(node)) return locations.get(node)
    if (!node.parent || !isTypeReferenceNode(node.parent)) return checker.getSymbolAtLocation(node)
    let owner: Node = node.parent
    while (owner.parent && !isSourceFile(owner.parent) && !isModuleBlock(owner.parent) && !isBlock(owner.parent)) {
      owner = owner.parent
    }
    const names: Node[] = []
    function collect(child: Node): void {
      if (isBlock(child)) return
      if (isTypeReferenceNode(child)) names.push(child.typeName)
      child.forEachChild(collect)
    }
    collect(owner)
    if (names.length < 2) return checker.getSymbolAtLocation(node)
    const symbols = checker.getSymbolAtLocation(names)
    names.forEach((name, index) => locations.set(name, symbols[index]))
    if (!locations.has(node)) return checker.getSymbolAtLocation(node)
    return locations.get(node)
  }

  function query(property: PropertyKey) {
    if (property === 'getSymbolAtLocation') return symbolAt
    if (property === 'getExportsOfModule') return exportsOf
    if (property === 'getAliasedSymbol') return (symbol: NativeSymbol) => aliases.get(symbol) ?? checker.getAliasedSymbol(symbol)
    if (property === 'getMergedSymbol') return (symbol: NativeSymbol) => merged.get(symbol) ?? checker.getMergedSymbol(symbol)
    const method = Reflect.get(checker, property) as unknown
    if (typeof method !== 'function') throw new Error('Unsupported native Typert query: ' + String(property))
    return method
  }

  return new Proxy({} as ts.TypeChecker, {
    get(target, property) {
      if (Object.hasOwn(target, property)) return Reflect.get(target, property)
      const method = query(property)
      const unary = new WeakMap<object, unknown>()
      const binary = new WeakMap<object, Map<unknown, unknown>>()
      const call = (...args: unknown[]) => {
        const first = args[0]
        if (first && typeof first === 'object') {
          if (args.length === 1) {
            if (!unary.has(first)) unary.set(first, types.wrap(Reflect.apply(method, checker, [types.unwrap(first)])))
            return unary.get(first)
          }
          // In particular, validation and projection both ask for a property's
          // type. Keep the location in the key to respect contextual narrowing.
          if (args.length === 2) {
            let results = binary.get(first)
            if (!results) binary.set(first, results = new Map())
            if (!results.has(args[1])) results.set(args[1], types.wrap(Reflect.apply(method, checker, args.map(types.unwrap))))
            return results.get(args[1])
          }
        }
        return types.wrap(Reflect.apply(method, checker, args.map(types.unwrap)))
      }
      Object.defineProperty(target, property, { value: call })
      return call
    },
  })
}
