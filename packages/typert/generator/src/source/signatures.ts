/** Written declarations, their documentation and references in the printed signature. */
import type ts from 'typescript'
import type { SourceFactsInput } from '../compiler/analyzer.ts'
import { sourceFunction } from './access.ts'
import type { SourceDeclarations } from './declarations.ts'
import type { SourceItem } from './model.ts'

type Link = NonNullable<SourceItem['signatureLinks']>[number]

interface Surface {
  signatures: Set<string>
  signature: string
  links: Link[]
  docs: Set<string>
  typeRefs: Set<string>
  valueRefs: Set<string>
  parent?: string
}

type NamedType = ts.ClassLikeDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration

/**
 * Select declarations that can contribute the type side of a symbol.
 * @param syntax - Syntax operations of the compiler that owns these nodes.
 * @param node - declaration candidate in the current Program.
 * @returns whether this declaration can supply a named type in a signature.
 */
export function namedType(syntax: typeof ts, node: ts.Node): node is NamedType {
  return syntax.isClassLike(node) || syntax.isInterfaceDeclaration(node) || syntax.isTypeAliasDeclaration(node)
    || syntax.isEnumDeclaration(node)
}

/** An embedded implementation is not part of a declaration signature. */
function containsBody(syntax: typeof ts, node: ts.Node): boolean {
  return (syntax.isFunctionLike(node) && 'body' in node && node.body !== undefined) || syntax.isClassLike(node)
    || syntax.forEachChild(node, item => containsBody(syntax, item)) === true
}

/** An explicit undefined constituent already documents how to request the default. */
function includesUndefined(syntax: typeof ts, type: ts.TypeNode): boolean {
  if (syntax.isParenthesizedTypeNode(type)) return includesUndefined(syntax, type.type)
  return type.kind === syntax.SyntaxKind.UndefinedKeyword
    || (syntax.isUnionTypeNode(type) && type.types.some(item => includesUndefined(syntax, item)))
}

/**
 * Join annotations to same-Program declarations. Only type syntax is traversed for references;
 * a local variable in a method body is not part of its contract.
 * @param input - compiler face that assigned the declaration symbols.
 * @param index - live declaration index; newly registered signature dependencies join this traversal once.
 * @param items - live records keyed by merged symbol, read after the traversal finishes.
 * @returns declarations with their written signatures and direct references to types and queried values.
 */
export function withTypeLinks(
  input: SourceFactsInput, index: SourceDeclarations, items: Iterable<SourceItem>,
): SourceItem[] {
  const { syntax } = input
  const { itemByNode: nodes } = index
  const references = new WeakMap<ts.Identifier, string>()
  const print = (node: ts.Node) => input.printSource([node], references).text
  function enumSignature(member: ts.EnumMember): string {
    const key = print(member.name)
    const value = input.checker.getConstantValue(member)
    if (value !== undefined) return `${key} = ${typeof value === 'string' ? JSON.stringify(value) : String(value)}`
    if (!member.initializer) return key
    const expression = containsBody(syntax, member.initializer) ? '<computed>' : print(member.initializer)
    return `${key} = ${expression}`
  }
  const surfaces = new Map<string, Surface>()
  // A function and an interface can share a symbol. A class or enum has one declaration for both roles.
  const typeTargets = new Map<ts.Symbol, SourceItem | undefined>()
  const valueTargets = new Map<ts.Symbol, SourceItem | undefined>()
  function targetOf(name: ts.Node, query = false): SourceItem | undefined {
    const raw = input.checker.getSymbolAtLocation(name)
    if (!raw) return
    const symbol = input.resolveSymbol(raw)
    const wantType = !query || (symbol.flags & (syntax.SymbolFlags.Class | syntax.SymbolFlags.Enum | syntax.SymbolFlags.EnumMember)) !== 0
    const targets = wantType ? typeTargets : valueTargets
    if (targets.has(symbol)) return targets.get(symbol)
    let target: SourceItem | undefined
    for (const part of symbol.declarations ?? []) {
      const declaration = syntax.isEnumMember(part) ? part.parent : part
      if (namedType(syntax, declaration) !== wantType) continue
      const file = declaration.getSourceFile().fileName
      if (/[\\/]node_modules[\\/]/u.test(file) || !input.packageOf(file)) continue
      const item = index.ref(declaration)
      if (item) target = item
    }
    targets.set(symbol, target)
    return target
  }
  for (const [node, item] of nodes) {
    if (!item) continue
    const surface: Surface = surfaces.get(item.id) ?? {
      signatures: new Set(), signature: '', links: [], docs: new Set(), typeRefs: new Set(), valueRefs: new Set(),
    }
    surfaces.set(item.id, surface)
    if (item.kind === 'member' && !item.owner && (syntax.isTypeLiteralNode(node.parent) || syntax.isObjectLiteralExpression(node.parent))) {
      const ancestor = syntax.findAncestor(node.parent, parent => nodes.get(parent) !== undefined || syntax.isBlock(parent))
      const parent = ancestor && nodes.get(ancestor)
      if (parent && (syntax.isTypeLiteralNode(node.parent) || parent.member === 'property')) surface.parent = parent.id
    }
    for (const doc of syntax.getJSDocCommentsAndTags(node)) {
      if (!syntax.isJSDoc(doc)) continue
      const text = doc.getText().slice(3, -2).replace(/^[\t ]*\* ?/gm, '').replaceAll('\r\n', '\n').trim()
      if (text) surface.docs.add(text)
    }
    const visit = (part: ts.Node): void => {
      let name: ts.Node | undefined
      if (syntax.isTypeReferenceNode(part)) name = part.typeName
      else if (syntax.isTypeQueryNode(part)) name = part.exprName
      else if (syntax.isImportTypeNode(part)) name = part.qualifier
      else if (syntax.isExpressionWithTypeArguments(part)) name = part.expression
      if (name) {
        const target = targetOf(name, syntax.isTypeQueryNode(part) || (syntax.isImportTypeNode(part) && part.isTypeOf))
        if (target?.kind === 'type') {
          surface.typeRefs.add(target.id)
          let token = name
          if (syntax.isQualifiedName(name)) token = name.right
          else if (syntax.isPropertyAccessExpression(name)) token = name.name
          if (syntax.isIdentifier(token)) references.set(token, target.id)
        } else if (target) surface.valueRefs.add(target.id)
      }
      if (syntax.isTypeLiteralNode(part)) for (const member of part.members) index.ref(member)
      syntax.forEachChild(part, visit)
    }
    const add = (...parts: (ts.Node | string)[]): void => {
      for (const part of parts) if (typeof part !== 'string') visit(part)
      const { text, spans: links } = input.printSource(parts, references)
      // Two augmentations can print the same local alias but refer to different declarations.
      const key = JSON.stringify([text, links])
      if (surface.signatures.has(key)) return
      surface.signatures.add(key)
      if (surface.signature) surface.signature += '\n'
      const offset = surface.signature.length
      for (const { start, end, target } of links) surface.links.push({ start: offset + start, end: offset + end, target })
      surface.signature += text
    }
    const generics = (params?: readonly ts.TypeParameterDeclaration[]) => {
      if (!params?.length) return []
      return ['<', ...params.flatMap((param, i) => i ? [', ', param] : [param]), '>']
    }
    const callable = (fn: ts.SignatureDeclaration): void => {
      const parts: (ts.Node | string)[] = [label, ...generics(fn.typeParameters), '(']
      for (const [index, param] of fn.parameters.entries()) {
        const name = syntax.isIdentifier(param.name) ? param.name.text : `arg${String(index)}`
        if (index) parts.push(', ')
        const optional = !param.dotDotDotToken && input.checker.isOptionalParameter(param)
        parts.push(`${param.dotDotDotToken ? '...' : ''}${name}${optional ? '?' : ''}`)
        const { type } = param
        if (!type) continue
        parts.push(': ')
        // A default before a required argument accepts undefined but still occupies a position.
        if (param.initializer && !optional && !includesUndefined(syntax, type)) {
          if (syntax.isFunctionTypeNode(type) || syntax.isConstructorTypeNode(type)
            || syntax.isConditionalTypeNode(type)) parts.push('(', type, ')')
          else parts.push(type)
          parts.push(' | undefined')
        } else parts.push(type)
      }
      parts.push(')')
      if (fn.type) parts.push(': ', fn.type)
      add(...parts)
    }
    const optional = 'questionToken' in node && node.questionToken ? '?' : ''
    const modifiers = syntax.canHaveModifiers(node) ? syntax.getModifiers(node) : undefined
    const readonly = modifiers?.some(m => m.kind === syntax.SyntaxKind.ReadonlyKeyword)
    const abstract = modifiers?.some(m => m.kind === syntax.SyntaxKind.AbstractKeyword)
    const name = syntax.isClassElement(node) || syntax.isTypeElement(node) || syntax.isPropertyAssignment(node) ? node.name : undefined
    // Symbol names omit literal quoting and can include Program-local numbers for computed keys.
    let spelling = item.name
    if (name && (syntax.isStringLiteral(name) || syntax.isComputedPropertyName(name))) {
      spelling = containsBody(syntax, name) ? '<computed>' : print(name)
    }
    let label = `${readonly ? 'readonly ' : ''}${spelling}${optional}`
    if (abstract && item.kind === 'member') {
      if (syntax.isGetAccessorDeclaration(node)) label = `get ${label}`
      if (syntax.isSetAccessorDeclaration(node)) label = `set ${label}`
      label = `abstract ${label}`
    }
    if (syntax.isEnumDeclaration(node)) {
      const prefix = node.modifiers?.some(m => m.kind === syntax.SyntaxKind.ConstKeyword) ? 'const ' : ''
      for (const member of node.members) index.ref(member)
      add(`${prefix}enum ${label} { ${node.members.map(enumSignature).join(', ')} }`)
    } else if (syntax.isEnumMember(node)) add(enumSignature(node))
    else if (syntax.isTypeAliasDeclaration(node)) add(`type ${label}`, ...generics(node.typeParameters), ' = ', node.type)
    else if (syntax.isInterfaceDeclaration(node) || syntax.isClassLike(node)) {
      const heritage: (ts.Node | string)[] = []
      for (const clause of node.heritageClauses ?? []) {
        heritage.push(clause.token === syntax.SyntaxKind.ExtendsKeyword ? ' extends ' : ' implements ')
        for (const [index, type] of clause.types.entries()) {
          if (index) heritage.push(', ')
          heritage.push(containsBody(syntax, type) ? '<computed>' : type)
        }
      }
      add(`${abstract ? 'abstract ' : ''}${item.form} ${label}`, ...generics(node.typeParameters), ...heritage)
      for (const member of node.members) {
        index.ref(member)
        if (syntax.isConstructorDeclaration(member)) for (const param of member.parameters) index.ref(param)
        if (syntax.isCallSignatureDeclaration(member) || syntax.isConstructSignatureDeclaration(member)
          || syntax.isIndexSignatureDeclaration(member)) {
          add(member)
        }
      }
    } else if (syntax.isFunctionLike(node)) callable(node)
    else if (syntax.isShorthandPropertyAssignment(node)) add(label)
    else if (syntax.isPropertySignature(node) || syntax.isPropertyDeclaration(node) || syntax.isVariableDeclaration(node)
      || syntax.isParameter(node) || syntax.isPropertyAssignment(node)) {
      if (!syntax.isPropertyAssignment(node) && node.type) add(`${label}: `, node.type)
      else {
        const value = !syntax.isPropertySignature(node) && sourceFunction(syntax, node.initializer)
        if (value) callable(value)
        else add(label)
      }
    }
  }
  return Array.from(items, (item) => {
    const surface = surfaces.get(item.id)
    if (!surface) return item
    return { ...item, ...(surface.parent ? { parent: surface.parent } : {}),
      ...(surface.typeRefs.size ? { typeRefs: [...surface.typeRefs] } : {}),
      ...(surface.valueRefs.size ? { valueRefs: [...surface.valueRefs] } : {}),
      ...(surface.signatures.size ? { signature: surface.signature } : {}),
      ...(surface.links.length ? { signatureLinks: surface.links } : {}),
      ...(surface.docs.size ? { doc: [...surface.docs].join('\n') } : {}) }
  })
}
