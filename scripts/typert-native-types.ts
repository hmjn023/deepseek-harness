/** Checker values used by Typert's analyzer, backed by one native program. */

import type { Node } from 'typescript7/ast'
import type { Checker, IndexInfo, NodeHandle, Signature, Symbol as NativeSymbol, Type } from 'typescript7/sync'

interface NativeTypes {
  wrap(value: unknown): unknown
  unwrap(value: unknown): unknown
}

/**
 * Keep the same wrapper for each native symbol and type. The analyzer uses reference
 * equality to match re-exports and to detect cycles in Remote codecs. Resolve lazy
 * properties only on access, while the owning native program is alive.
 * @param checker - checker owning these values.
 * @returns conversions for the subset of checker results and arguments used by Typert.
 */
export function nativeTypes(checker: Checker): NativeTypes {
  const views = new WeakMap<object, object>()
  const originals = new WeakMap<object, object>()

  const declarations = new WeakMap<NodeHandle, Node>()
  function declaration(handle: NodeHandle | undefined) {
    if (!handle) return undefined
    const cached = declarations.get(handle)
    if (cached) return cached
    const resolved = handle.resolve()
    if (!resolved) throw new Error(`Typert could not resolve declaration ${handle.path}#${String(handle.index)}`)
    declarations.set(handle, resolved)
    return resolved
  }

  function symbolView(symbol: NativeSymbol) {
    return {
      name: symbol.name,
      escapedName: symbol.escapedName,
      flags: symbol.flags,
      getName: () => symbol.name,
      get declarations() { return symbol.declarations.map(declaration) },
      get valueDeclaration() { return declaration(symbol.valueDeclaration) },
    }
  }

  function typeView(type: Type) {
    return {
      // The pinned compilers share the TypeFlags, SymbolFlags and ElementFlags
      // masks used by the analyzer.
      flags: type.flags,
      get value() {
        if (!type.isLiteralType()) return undefined
        const value = type.value
        if (typeof value !== 'bigint') return value
        return { negative: value < 0n, base10Value: String(value < 0n ? -value : value) }
      },
      get intrinsicName() {
        if (type.isBooleanLiteralType()) return String(type.value)
        return type.isIntrinsicType() ? type.intrinsicName : undefined
      },
      get escapedName() { return type.isUniqueESSymbolType() ? type.escapedName : undefined },
      get aliasSymbol() { return wrap(type.getAliasSymbol()) },
      get target() { return type.isTypeReference() ? wrap(type.getTarget()) : undefined },
      get elementFlags() { return type.isTupleTypeTarget() ? type.elementFlags : undefined },
      get types() {
        if (!type.isUnionType() && !type.isIntersectionType()) return undefined
        return wrap(type.getTypes())
      },
      isUnion: () => type.isUnionType(),
      isIntersection: () => type.isIntersectionType(),
      isStringLiteral: () => type.isStringLiteralType(),
      isNumberLiteral: () => type.isNumberLiteralType(),
      getSymbol: () => wrap(type.getSymbol()),
      getCallSignatures: () => wrap(type.getCallSignatures()),
      getConstructSignatures: () => wrap(type.getConstructSignatures()),
    }
  }

  function signatureView(signature: Signature) {
    return {
      get declaration() { return declaration(signature.declaration) },
      getReturnType: () => wrap(checker.getReturnTypeOfSignature(signature)),
    }
  }

  function indexView(info: IndexInfo) {
    return {
      keyType: wrap(info.keyType),
      type: wrap(info.valueType),
      isReadonly: info.isReadonly,
      get declaration() { return declaration(info.declaration) },
    }
  }

  function wrap(value: unknown): unknown {
    if (value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map(wrap)
    const cached = views.get(value)
    if (cached) return cached
    let view: object
    if ('isUnionType' in value) view = typeView(value as Type)
    else if ('escapedName' in value && 'declarations' in value) view = symbolView(value as NativeSymbol)
    else if ('getReturnType' in value) view = signatureView(value as Signature)
    else if ('keyType' in value && 'valueType' in value) view = indexView(value as IndexInfo)
    else if ('sourceFileId' in value && 'resolve' in value) return declaration(value as NodeHandle)
    else return value
    views.set(value, view)
    originals.set(view, value)
    return view
  }

  function unwrap(value: unknown): unknown {
    if (value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map(unwrap)
    return originals.get(value) ?? value
  }

  return { wrap, unwrap }
}
