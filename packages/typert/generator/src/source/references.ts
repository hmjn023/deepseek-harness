/** Explicit references to indexed types in the borrowed Program's authored workspace sources. */
import type ts from 'typescript'
import type { SourceFactsInput } from '../compiler/analyzer.ts'
import type { SourceDeclarations } from './declarations.ts'
import type { SourceItem, SourceTypeUse } from './model.ts'

function meaning(syntax: typeof ts, node: ts.Identifier): SourceTypeUse['kind'] | undefined {
  const parent = node.parent
  if (syntax.isImportSpecifier(parent)) return node === parent.name ? 'import' : undefined
  if (syntax.isImportClause(parent) || syntax.isImportEqualsDeclaration(parent)) return 'import'
  if (syntax.isExportSpecifier(parent)) return node === (parent.propertyName ?? parent.name) ? 'export' : undefined
  if (syntax.isExportAssignment(parent)) return 'export'
  let name: ts.Node = node
  while (syntax.isQualifiedName(name.parent) || syntax.isPropertyAccessExpression(name.parent)) name = name.parent
  const owner = name.parent
  if (syntax.isTypeQueryNode(owner) || (syntax.isImportTypeNode(owner) && owner.isTypeOf)) return 'query'
  if (syntax.isExpressionWithTypeArguments(owner) && syntax.isHeritageClause(owner.parent)) return 'heritage'
  if (syntax.isTypeReferenceNode(owner) || syntax.isImportTypeNode(owner) || syntax.isPartOfTypeNode(node)) return 'type'
  return 'value'
}

/**
 * Find explicit mentions of types already known to this face, including import aliases and ordinary function bodies.
 * @param input - the borrowed Program's authored sources and checker.
 * @param index - lexical owners and source ranges on this face.
 * @param declarations - canonical compiler identities of indexed declarations.
 * @returns one site per identifier, never a synthetic call or an inferred variable type.
 */
export function typeOccurrences(
  input: SourceFactsInput, index: SourceDeclarations, declarations: Pick<ReadonlyMap<ts.Symbol, SourceItem>, 'get'>,
): SourceTypeUse[] {
  const { syntax } = input
  const { checker } = input
  const { itemByNode: nodes } = index
  const uses: SourceTypeUse[] = []
  const targets = new Map<ts.Symbol, SourceItem | undefined>()
  const seenDocs = new Set<ts.JSDoc>()
  function record(node: ts.Identifier, pkg: string, container: SourceItem | undefined, doc = false): void {
    const parent = node.parent
    let raw: ts.Symbol | undefined
    if (syntax.isExportSpecifier(parent)) raw = checker.getExportSpecifierLocalTargetSymbol(parent)
    else if (syntax.isShorthandPropertyAssignment(parent) && parent.name === node) raw = checker.getShorthandAssignmentValueSymbol(parent)
    else raw = checker.getSymbolAtLocation(node)
    if (!raw) return
    if (!targets.has(raw)) {
      const symbol = input.resolveSymbol(raw)
      const item = declarations.get(symbol)
      targets.set(raw, item?.kind === 'type' ? item : undefined)
    }
    const item = targets.get(raw)
    if (!item || raw.declarations?.some(d => syntax.getNameOfDeclaration(d) === node && !syntax.isImportSpecifier(d)
      && !syntax.isImportClause(d) && !syntax.isImportEqualsDeclaration(d))) return
    const kind = doc ? 'doc' : meaning(syntax, node)
    if (!kind || ((kind === 'query' || kind === 'value') && item.form !== 'class' && item.form !== 'enum')) return
    uses.push({ target: item.id, package: pkg, at: index.range(node), kind,
      ...(container ? { container: container.id, enclosing: container.name } : {}) })
  }
  for (const file of input.workspaceSources) {
    const pkg = input.packageOf(file.fileName)
    if (!pkg) continue
    const visit = (node: ts.Node, enclosing?: SourceItem): void => {
      if (syntax.isIdentifier(node)) { record(node, pkg, enclosing); return }
      const owner = nodes.get(node) ?? enclosing
      if (nodes.has(node) || syntax.isStatement(node)) for (const doc of syntax.getJSDocCommentsAndTags(node)) {
        if (!syntax.isJSDoc(doc) || seenDocs.has(doc)) continue
        seenDocs.add(doc)
        const links = (part: ts.Node): void => {
          if (syntax.isJSDocLinkLike(part)) {
            const mention = (name: ts.Node): void => {
              if (syntax.isIdentifier(name)) record(name, pkg, owner, true)
              else syntax.forEachChild(name, mention)
            }
            if (part.name) mention(part.name)
          } else syntax.forEachChild(part, links)
        }
        links(doc)
      }
      syntax.forEachChild(node, (child) => { visit(child, owner) })
    }
    visit(file)
  }
  return uses
}
