/** Declaration identities and source queries scoped to one borrowed TypeScript checker. */
import type ts from 'typescript'
import type { SourceFactsInput } from '../compiler/analyzer.ts'
import type { SourceLocation } from '../model/model.ts'
import { isValueWrapper, sourceCallee, sourceFunction, sourceValue } from './access.ts'
import type { SourceItem, SourceRange, SourceTypeUse } from './model.ts'
import { typeOccurrences } from './references.ts'
import { namedType, withTypeLinks } from './signatures.ts'

function memberDeclaration(syntax: typeof ts, node: ts.Node): node is ts.MethodDeclaration | ts.MethodSignature
  | ts.PropertyDeclaration | ts.PropertySignature
  | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration | ts.ConstructorDeclaration
  | ts.ParameterPropertyDeclaration | ts.PropertyAssignment | ts.ShorthandPropertyAssignment {
  return syntax.isMethodDeclaration(node) || syntax.isMethodSignature(node) || syntax.isPropertyDeclaration(node)
    || syntax.isPropertySignature(node)
    || syntax.isGetAccessorDeclaration(node) || syntax.isSetAccessorDeclaration(node) || syntax.isConstructorDeclaration(node)
    || syntax.isParameterPropertyDeclaration(node, node.parent) || syntax.isPropertyAssignment(node)
      || syntax.isShorthandPropertyAssignment(node)
}

/** TypeScript also represents destructuring assignment targets as object literals. */
function assignmentTarget(syntax: typeof ts, node: ts.Node): boolean {
  while (syntax.isObjectLiteralExpression(node.parent) || syntax.isPropertyAssignment(node.parent)
    || syntax.isArrayLiteralExpression(node.parent) || syntax.isSpreadElement(node.parent)) node = node.parent
  const { parent } = node
  if (syntax.isBinaryExpression(parent)) return parent.left === node && parent.operatorToken.kind === syntax.SyntaxKind.EqualsToken
  return (syntax.isForOfStatement(parent) || syntax.isForInStatement(parent)) && parent.initializer === node
}

/** Register nodes while visiting sources. Finish and discard the index before returning its borrowed compiler face. */
export class SourceDeclarations {
  // Constructors share their class node; mapped properties without a declaration use their qualified id.
  private readonly declarations = new Map<ts.Symbol | ts.Node | string, SourceItem>()
  private readonly nodes = new Map<ts.Node, SourceItem | undefined>()
  private readonly memberNames = new Map<string, Map<string, string>>()
  private readonly ids = new Map<ts.Symbol | ts.Node, string>()
  private readonly assigned = new Set<string>()

  /** Live, per-part identities. Merged declarations share an id, not a source location. */
  readonly itemByNode: ReadonlyMap<ts.Node, SourceItem | undefined> = this.nodes

  /** @param input - source files and identity helpers from the same Program. */
  constructor(private readonly input: SourceFactsInput) {}

  /**
   * Locate a written member, even when its name follows a modifier or decorator.
   * @param location - name position in this compiler face.
   * @returns the member's canonical id, absent for synthetic members.
   */
  memberAt(location: SourceLocation): string | undefined {
    return this.memberNames.get(location.file)?.get(`${String(location.line)}:${String(location.column)}`)
  }

  /**
   * Locate a declaration or expression without including its leading trivia.
   * @param node - a node from this face.
   * @returns the root-relative source range with an exclusive end.
   */
  range(node: ts.Node): SourceRange {
    const end = node.getSourceFile().getLineAndCharacterOfPosition(node.end)
    return { ...this.input.location(node), endLine: end.line + 1, endColumn: end.character + 1 }
  }

  /** Only otherwise indistinguishable names need an ordinal. */
  private idFor(identity: ts.Symbol | ts.Node, path: string): string {
    const existing = this.ids.get(identity)
    if (existing !== undefined) return existing
    let id = path
    for (let n = 2; this.assigned.has(id); n++) id = `${path}:${String(n)}`
    this.ids.set(identity, id)
    this.assigned.add(id)
    return id
  }

  /** Preserve exported ids and distinguish nested declarations by their enclosing names, not line numbers. */
  private symbolPath(symbol: ts.Symbol, base: string = this.input.symbolId(symbol)): string {
    const { syntax } = this.input
    const declaration = symbol.declarations?.[0]
    if (!declaration || syntax.isSourceFile(declaration)
      || syntax.isSourceFile(declaration.parent) || (syntax.isVariableDeclaration(declaration)
      && syntax.isVariableStatement(declaration.parent.parent) && syntax.isSourceFile(declaration.parent.parent.parent))) return base
    const scope: string[] = []
    for (let node = declaration.parent; !syntax.isSourceFile(node); node = node.parent) {
      if (!namedType(syntax, node) && !syntax.isFunctionLike(node) && !memberDeclaration(syntax, node) && !syntax.isModuleDeclaration(node)
        && !syntax.isVariableDeclaration(node) && !syntax.isParameter(node)) continue
      const name = syntax.getNameOfDeclaration(node)
      if (!name || syntax.isComputedPropertyName(name) || !('text' in name)) continue
      const stat = syntax.getCombinedModifierFlags(node) & syntax.ModifierFlags.Static
      scope.push(`${stat ? 'static:' : ''}${encodeURIComponent(name.text)}`)
    }
    return `${base}@${scope.reverse().join('/')}`
  }

  /** A class uses its own name, or its direct const binding when anonymous. */
  private className(node: ts.ClassLikeDeclaration): ts.Identifier | undefined {
    const { syntax } = this.input
    if (node.name) return node.name
    let expression: ts.Node = node
    while (isValueWrapper(syntax, expression.parent)) expression = expression.parent
    const binding = expression.parent
    if (syntax.isVariableDeclaration(binding) && syntax.isIdentifier(binding.name)
      && syntax.isVariableDeclarationList(binding.parent) && (binding.parent.flags & syntax.NodeFlags.Const)) return binding.name
  }

  /** The unique-symbol type points to the key's declaration even through an import alias or a static property. */
  private uniqueKey(name: ts.ComputedPropertyName): { name: string; path: string } | undefined {
    const { syntax } = this.input
    const type = this.input.checker.getTypeAtLocation(name.expression)
    if (!(type.flags & syntax.TypeFlags.UniqueESSymbol)) return undefined
    const raw = type.getSymbol()
    if (!raw) return undefined
    const key = this.input.resolveSymbol(raw)
    return { name: `__@${key.name}`, path: `symbol:${encodeURIComponent(this.symbolPath(key))}` }
  }

  /**
   * Register a declaration and its owner without visiting the implementation.
   * @param node - any node visited on this face.
   * @returns the identity of this written part, or undefined for external and unsupported nodes.
   */
  ref(node: ts.Node): SourceItem | undefined {
    const { syntax } = this.input
    if (!namedType(syntax, node) && !memberDeclaration(syntax, node) && !syntax.isEnumMember(node)
      && !syntax.isFunctionDeclaration(node) && !syntax.isVariableDeclaration(node)) return undefined
    const { input, nodes, declarations } = this
    if (nodes.has(node)) return nodes.get(node)
    const { checker } = input
    const pkg = input.packageOf(node.getSourceFile().fileName)
    if (pkg === undefined || (syntax.isVariableDeclaration(node) && !sourceFunction(syntax, node.initializer))) {
      nodes.set(node, undefined)
      return undefined
    }
    const objectField = syntax.isPropertyAssignment(node) || syntax.isShorthandPropertyAssignment(node)
    const property = objectField || syntax.isPropertyDeclaration(node) || syntax.isPropertySignature(node)
      || syntax.isEnumMember(node) || syntax.isParameter(node)
    const callable = property && checker.getNonNullableType(checker.getTypeAtLocation(node)).getCallSignatures().length > 0
    if (objectField) {
      // Keep object literal containers for nested members, not ordinary data fields.
      if (!callable && !(syntax.isPropertyAssignment(node) && syntax.isObjectLiteralExpression(sourceValue(syntax, node.initializer))))
        return undefined
      if (assignmentTarget(syntax, node)) return undefined
    }
    const name = syntax.isClassLike(node) ? this.className(node) : syntax.getNameOfDeclaration(node)
    const parent = syntax.isParameter(node) ? node.parent.parent : node.parent
    const owner = namedType(syntax, parent) ? this.ref(parent)?.id : undefined
    let kind: SourceItem['kind']
    if (namedType(syntax, node)) kind = 'type'
    else if (syntax.isConstructorDeclaration(node)) kind = 'constructor'
    else if (syntax.isFunctionDeclaration(node) || syntax.isVariableDeclaration(node)) kind = 'function'
    else kind = 'member'
    const raw = name === undefined ? undefined : checker.getSymbolAtLocation(name)
    const symbol = raw === undefined ? undefined : input.resolveSymbol(raw)
    // A read/write property has one identity. Visit the getter first so both its primary record
    // and the order of its signature ranges are independent of the order of the two declarations.
    if (syntax.isSetAccessorDeclaration(node)) {
      const getter = symbol?.declarations?.find(syntax.isGetAccessorDeclaration)
      if (getter) this.ref(getter)
    }
    const key = name && syntax.isComputedPropertyName(name) ? this.uniqueKey(name) : undefined
    const text = kind === 'constructor' ? 'constructor' : key?.name ?? symbol?.name
    if (text === undefined) {
      nodes.set(node, undefined)
      return undefined
    }
    const at = this.range(node)
    const flags = syntax.getCombinedModifierFlags(node)
    const stat = syntax.isEnumMember(node) || (flags & syntax.ModifierFlags.Static) !== 0
    let form: SourceItem['form']
    if (syntax.isClassLike(node)) form = 'class'
    else if (syntax.isInterfaceDeclaration(node)) form = 'interface'
    else if (syntax.isTypeAliasDeclaration(node)) form = 'alias'
    else if (syntax.isEnumDeclaration(node)) form = 'enum'
    let member: SourceItem['member']
    if (syntax.isMethodDeclaration(node) || syntax.isMethodSignature(node)) member = 'method'
    else if (property) member = 'property'
    else if (syntax.isGetAccessorDeclaration(node)) member = 'get'
    else if (syntax.isSetAccessorDeclaration(node)) member = 'set'
    let visibility: SourceItem['visibility']
    if (name && syntax.isPrivateIdentifier(name)) visibility = '#private'
    else if (flags & syntax.ModifierFlags.Private) visibility = 'private'
    else if (flags & syntax.ModifierFlags.Protected) visibility = 'protected'
    // A merged symbol may denote both a type and a function. Overloads still share the value declaration.
    const value = kind === 'function' && symbol && (symbol.flags & syntax.SymbolFlags.Type) ? symbol.valueDeclaration : undefined
    const identity = value ?? symbol ?? node.parent
    // Reserve ':' for static, symbol and mapped tags and ordinals, without changing ordinary keys such as 'agent/start'.
    const segment = key?.path ?? text.replaceAll('%', '%25').replaceAll(':', '%3A')
    let path = `${pkg}:${at.file}#${segment}`
    if (owner !== undefined) path = `${owner}.${stat ? 'static:' : ''}${segment}`
    else if (symbol !== undefined) path = this.symbolPath(symbol, kind === 'member' ? path : undefined)
    const id = this.idFor(identity, value ? `${path}:value` : path)
    const nameAt = name === undefined ? undefined : input.location(name)
    if (kind === 'member' && nameAt) {
      const names = this.memberNames.get(nameAt.file) ?? new Map<string, string>()
      names.set(`${String(nameAt.line)}:${String(nameAt.column)}`, id)
      this.memberNames.set(nameAt.file, names)
    }
    const ownsName = nameAt !== undefined && (nameAt.line !== at.line || nameAt.column !== at.column)
    const block = memberDeclaration(syntax, node) ? parent.parent : parent
    const module = syntax.isModuleBlock(block) && syntax.isModuleDeclaration(block.parent) && syntax.isStringLiteral(block.parent.name)
      ? block.parent.name.text : undefined
    const earlier = declarations.get(identity)
    const bases = [...earlier?.heritage ?? []]
    if (syntax.isClassLike(node) || syntax.isInterfaceDeclaration(node)) {
      for (const clause of node.heritageClauses ?? []) {
        const kind = clause.token === syntax.SyntaxKind.ExtendsKeyword ? 'extends' : 'implements'
        for (const type of clause.types) {
          const rawBase = checker.getSymbolAtLocation(type.expression)
          if (!rawBase) continue
          let base = input.resolveSymbol(rawBase)
          if (syntax.isClassLike(node) && kind === 'extends') {
            const { value } = sourceCallee(input, type.expression)
            const name = value && syntax.isClassLike(value) ? this.className(value) : undefined
            if (name) {
              const actual = checker.getSymbolAtLocation(name)
              if (actual) base = input.resolveSymbol(actual)
            } else if (base.valueDeclaration && (syntax.isParameter(base.valueDeclaration)
              || (syntax.isVariableDeclaration(base.valueDeclaration) && base.valueDeclaration.initializer))) continue
          }
          const target = this.idFor(base, this.symbolPath(base))
          if (!bases.some(link => link.kind === kind && link.target === target)) bases.push({ kind, target })
        }
      }
    }
    const item: SourceItem = {
      id, name: text, kind, ...(owner === undefined ? {} : { owner }), ...(stat ? { static: true } : {}),
      package: pkg, at, ...(ownsName ? { nameAt } : {}), ...(module === undefined ? {} : { augmentation: module }),
      ...(bases.length ? { heritage: bases } : {}), ...(form === undefined ? {} : { form }), ...(callable ? { callable: true } : {}),
      ...(member === undefined ? {} : { member }), ...(visibility === undefined ? {} : { visibility }),
    }
    nodes.set(node, item)
    if (!earlier) declarations.set(identity, item)
    else {
      const implementation = !syntax.isAccessor(node) && syntax.isFunctionLike(node) && 'body' in node && node.body !== undefined
      const main = implementation ? item : earlier
      const part = implementation ? earlier : item
      const { at, augmentation } = part
      declarations.set(identity, {
        ...main, ...(bases.length ? { heritage: bases } : {}),
        parts: [...earlier.parts ?? [], { package: part.package, at, ...(augmentation === undefined ? {} : { augmentation }) }],
      })
    }
    return item
  }

  /**
   * Register a callable mapped property with no written member declaration.
   * @param owner - named type that exposes the instantiated property and supplies its source location.
   * @param name - checker-resolved property key.
   * @param signature - declaration supplying the call signature, if known.
   * @returns the property identity shared by all sightings of this owner and key.
   */
  mapped(owner: SourceItem, name: string, signature: SourceItem | undefined): SourceItem {
    const id = `${owner.id}.mapped:${encodeURIComponent(name)}`
    const earlier = this.declarations.get(id)
    const refs = earlier?.typeRefs ?? []
    if (earlier && (signature?.kind !== 'type' || refs.includes(signature.id))) return earlier
    const item: SourceItem = {
      id, name, owner: owner.id, at: owner.at, package: owner.package, kind: 'member', member: 'property', mapped: true, callable: true,
      ...(signature?.kind === 'type' ? { typeRefs: [...refs, signature.id] } : {}),
    }
    this.declarations.set(id, item)
    return item
  }

  /**
   * Find the declaration that contributes a call signature, including a branch of a conditional type.
   * @param declaration - written declaration of a checker-resolved signature.
   * @returns its indexed owner, not an enclosing function that only accepts or returns the signature.
   */
  signatureOwner(declaration: ts.SignatureDeclaration | ts.JSDocSignature): SourceItem | undefined {
    const { syntax } = this.input
    if (syntax.isFunctionExpression(declaration) || syntax.isArrowFunction(declaration)) {
      let parent = declaration.parent
      while (isValueWrapper(syntax, parent)) parent = parent.parent
      return this.ref(parent)
    }
    if (!syntax.isCallSignatureDeclaration(declaration) && !syntax.isFunctionTypeNode(declaration)) return this.ref(declaration)
    let node: ts.Node = syntax.isCallSignatureDeclaration(declaration) ? declaration.parent : declaration
    if (syntax.isInterfaceDeclaration(node)) return this.ref(node)
    let parent = node.parent
    while (syntax.isParenthesizedTypeNode(parent) || syntax.isIntersectionTypeNode(parent) || syntax.isUnionTypeNode(parent)
      || (syntax.isConditionalTypeNode(parent) && (node === parent.trueType || node === parent.falseType))) {
      node = parent
      parent = node.parent
    }
    if (syntax.isTypeAliasDeclaration(parent) || syntax.isVariableDeclaration(parent)
      || syntax.isPropertySignature(parent) || syntax.isPropertyDeclaration(parent) || syntax.isParameter(parent)) return this.ref(parent)
    return undefined
  }

  /**
   * Follow written signatures to workspace dependencies, including those outside the selected roots.
   * @returns merged declarations and explicit mentions of indexed types across this face's authored sources.
   */
  finish(): { declarations: SourceItem[]; typeUses: SourceTypeUse[] } {
    const declarations = withTypeLinks(this.input, this, this.declarations.values())
    return { declarations, typeUses: typeOccurrences(this.input, this, this.declarations) }
  }
}
