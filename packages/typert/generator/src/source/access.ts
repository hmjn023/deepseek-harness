/** Member access on the borrowed checker, independent of the meaning of the receiver. */
import type ts from 'typescript'
import type { SourceFactsInput } from '../compiler/analyzer.ts'

/** One source member access. An empty property set means the key or receiver type is open. */
export interface SourceAccess {
  /** Expression before the access, or the object binding pattern whose type selects this property. */
  readonly receiver: ts.Expression | ts.ObjectBindingPattern
  readonly properties: readonly ts.Symbol[]
  readonly optional: boolean
}

function properties(syntax: typeof ts, checker: ts.TypeChecker, receiver: ts.Type, key: ts.Type): ts.Symbol[] {
  const result: ts.Symbol[] = []
  for (const type of key.isUnion() ? key.types : [key]) {
    let property: ts.Symbol | undefined
    if (type.isStringLiteral() || type.isNumberLiteral()) property = checker.getPropertyOfType(receiver, String(type.value))
    else if (type.flags & syntax.TypeFlags.UniqueESSymbol) {
      property = checker.getPropertiesOfType(receiver).find(p => p.escapedName === (type as ts.UniqueESSymbolType).escapedName)
    }
    if (!property) return []
    result.push(property)
  }
  return result
}

/**
 * Look up an observed member on a candidate receiver without re-escaping its compiler key.
 * @param checker - the compiler face's checker.
 * @param receiver - one possible receiver type.
 * @param property - the member selected at the original access.
 * @returns that receiver's property, or undefined when it has no matching member.
 */
export function receiverProperty(checker: ts.TypeChecker, receiver: ts.Type, property: ts.Symbol): ts.Symbol | undefined {
  if (String(property.escapedName).startsWith('__')) {
    return checker.getPropertiesOfType(receiver).find(member => member.escapedName === property.escapedName)
  }
  return checker.getPropertyOfType(receiver, property.name)
}

/**
 * Identify fields, including constructor parameter properties but not ordinary parameters.
 * @param syntax - Syntax operations of the compiler that owns these nodes.
 * @param node - the source declaration to classify.
 * @returns whether the declaration stores a class field.
 */
export function fieldDeclaration(
  syntax: typeof ts,
  node: ts.Declaration,
): node is ts.PropertyDeclaration | ts.ParameterPropertyDeclaration {
  return syntax.isPropertyDeclaration(node) || syntax.isParameterPropertyDeclaration(node, node.parent)
}

function isConst(syntax: typeof ts, node: ts.VariableDeclaration): boolean {
  return syntax.isVariableDeclarationList(node.parent) && (node.parent.flags & syntax.NodeFlags.Const) !== 0
}

/**
 * Recognize parentheses and type-only wrappers around a source expression.
 * @param syntax - Syntax operations of the compiler that owns these nodes.
 * @param node - candidate wrapper around a value.
 * @returns whether this node can be traversed to or from its inner expression.
 */
export function isValueWrapper(syntax: typeof ts, node: ts.Node): node is ts.Expression & { readonly expression: ts.Expression } {
  return syntax.isParenthesizedExpression(node) || syntax.isNonNullExpression(node) || syntax.isSatisfiesExpression(node)
    || syntax.isAsExpression(node) || syntax.isTypeAssertionExpression(node) || syntax.isExpressionWithTypeArguments(node)
}

/**
 * Strip parentheses and type-only wrappers from a callee or initializer.
 * @param syntax - Syntax operations of the compiler that owns these nodes.
 * @param node - the written expression.
 * @returns the inner source expression, without following aliases or changing checker type queries.
 */
export function sourceValue(syntax: typeof ts, node: ts.Expression): ts.Expression {
  while (isValueWrapper(syntax, node)) node = node.expression
  return node
}

/**
 * Identify an inline function without following a reference to another declaration.
 * @param syntax - Syntax operations of the compiler that owns these nodes.
 * @param initializer - the written initializer, if present.
 * @returns the function owned by the declaration, including through type-only wrappers.
 */
export function sourceFunction(
  syntax: typeof ts,
  initializer: ts.Expression | undefined,
): ts.ArrowFunction | ts.FunctionExpression | undefined {
  if (!initializer) return
  const value = sourceValue(syntax, initializer)
  if (syntax.isArrowFunction(value) || syntax.isFunctionExpression(value)) return value
}

/** Collect the written object binding path from leaf to root. */
function bindingPath(syntax: typeof ts, checker: ts.TypeChecker, binding: ts.BindingElement): {
  steps: SourceAccess[]
  initializer: ts.Expression | undefined
} | undefined {
  const steps: SourceAccess[] = []
  let owner: ts.Node = binding
  while (syntax.isBindingElement(owner)) {
    if (!syntax.isObjectBindingPattern(owner.parent) || owner.initializer || owner.dotDotDotToken) return
    const receiver = checker.getNonNullableType(checker.getTypeAtLocation(owner.parent))
    const name = owner.propertyName ?? owner.name
    let members: ts.Symbol[]
    if (syntax.isComputedPropertyName(name)) members = properties(syntax, checker, receiver, checker.getTypeAtLocation(name.expression))
    else {
      if (!syntax.isIdentifier(name) && !syntax.isStringLiteralLike(name) && !syntax.isNumericLiteral(name)) return
      const property = checker.getPropertyOfType(receiver, name.text)
      members = property ? [property] : []
    }
    steps.push({ receiver: owner.parent, properties: members, optional: false })
    owner = owner.parent.parent
  }
  if (syntax.isParameter(owner)) return { steps, initializer: undefined }
  if (syntax.isVariableDeclaration(owner) && isConst(syntax, owner)) {
    return { steps, initializer: owner.type ? undefined : owner.initializer }
  }
}

/**
 * Follow written member accesses and transparent const initializers, not execution or assignments.
 * @param input - the face containing the access.
 * @param expression - value expression, such as the callee of a call.
 * @returns accesses in receiver order and the root's source declaration, if known.
 */
export function sourceCallee(input: SourceFactsInput, expression: ts.Expression): {
  path: readonly SourceAccess[]
  value: ts.Declaration | undefined
} {
  const { syntax } = input
  const { checker } = input
  const path: SourceAccess[] = []
  const aliases = new Set<ts.Node>()
  let node = expression
  while (true) {
    node = sourceValue(syntax, node)
    if (syntax.isPropertyAccessExpression(node) || syntax.isElementAccessExpression(node)) {
      let members: ts.Symbol[]
      if (syntax.isPropertyAccessExpression(node)) {
        const property = checker.getSymbolAtLocation(node.name)
        members = property ? [property] : []
      } else {
        const receiver = checker.getNonNullableType(checker.getTypeAtLocation(node.expression))
        members = properties(syntax, checker, receiver, checker.getTypeAtLocation(node.argumentExpression))
      }
      path.push({ receiver: node.expression, properties: members, optional: node.questionDotToken !== undefined })
      node = node.expression
    } else if (syntax.isIdentifier(node) || node.kind === syntax.SyntaxKind.SuperKeyword) {
      const symbol = syntax.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node)
      const variable = symbol && input.resolveSymbol(symbol).valueDeclaration
      if (!variable) break
      if (aliases.has(variable)) return { path: [], value: undefined }
      aliases.add(variable)
      if (syntax.isBindingElement(variable)) {
        const binding = bindingPath(syntax, checker, variable)
        if (!binding) break
        path.push(...binding.steps)
        if (!binding.initializer) break
        node = binding.initializer
        continue
      }
      // A typed alias can identify the function value, but a retyped receiver may expose different members.
      if (!syntax.isVariableDeclaration(variable) || !isConst(syntax, variable) || !variable.initializer || (path.length && variable.type)
        || sourceFunction(syntax, variable.initializer)) {
        return { path: path.reverse(), value: variable }
      }
      node = variable.initializer
    } else if (syntax.isClassExpression(node)) return { path: path.reverse(), value: node }
    else break
  }
  return { path: path.reverse(), value: undefined }
}

/**
 * Identify source function references in a property initializer by compiler symbols and signatures.
 * @param input - the compiler face that owns the initializer.
 * @param property - the object property whose initializer may forward another property.
 * @returns referenced function declarations, not declarations that merely share a structural signature.
 */
export function referencedFunctions(
  input: SourceFactsInput, property: ts.PropertyAssignment | ts.ShorthandPropertyAssignment,
): readonly ts.Declaration[] {
  const { syntax } = input
  const { checker } = input
  const seen = new Set<ts.Declaration>()
  const resolve = (declaration: ts.Declaration): readonly ts.Declaration[] => {
    if (seen.has(declaration)) return []
    seen.add(declaration)
    if (syntax.isFunctionDeclaration(declaration)) {
      const symbol = declaration.name && checker.getSymbolAtLocation(declaration.name)
      return [symbol && input.resolveSymbol(symbol).valueDeclaration || declaration]
    }
    if (syntax.isMethodDeclaration(declaration)) {
      const symbol = checker.getSymbolAtLocation(declaration.name)
      return symbol?.declarations?.filter(node => syntax.isMethodDeclaration(node) && node.body !== undefined) ?? []
    }
    if (syntax.isArrowFunction(declaration) || syntax.isFunctionExpression(declaration)) {
      let parent = declaration.parent
      while (isValueWrapper(syntax, parent)) parent = parent.parent
      if (syntax.isVariableDeclaration(parent) || syntax.isPropertyAssignment(parent) || syntax.isPropertyDeclaration(parent)
        || (syntax.isParameter(parent) && fieldDeclaration(syntax, parent))) return [parent]
      return []
    }
    if (syntax.isVariableDeclaration(declaration) || syntax.isPropertyAssignment(declaration) || fieldDeclaration(syntax, declaration)) {
      if (sourceFunction(syntax, declaration.initializer)) return [declaration]
      return declaration.initializer ? references(declaration.initializer) : []
    }
    if (syntax.isShorthandPropertyAssignment(declaration)) return references(declaration.name)
    return []
  }
  const references = (expression: ts.Expression): readonly ts.Declaration[] => {
    const { path, value } = sourceCallee(input, expression)
    const access = path.at(-1)
    if (access) return access.properties.flatMap(property => input.resolveSymbol(property).declarations ?? []).flatMap(resolve)
    if (value) return resolve(value)
    const type = checker.getNonNullableType(checker.getTypeAtLocation(expression))
    return (type.isUnion() ? type.types : [type]).flatMap(type => type.getCallSignatures()
      .flatMap(signature => signature.declaration ? resolve(signature.declaration) : []))
  }
  return [...new Set(resolve(property))]
}
