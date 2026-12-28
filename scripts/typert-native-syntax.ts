/** Syntax operations used by the workspace generator, backed by the native SDK's trees. */
import { createRequire } from 'node:module'
import type ts from 'typescript'
import type { API } from 'typescript7/sync'
import type * as ast from 'tsrs/ast'
import { API as RustAPI } from 'tsrs/sync'

const load = createRequire(import.meta.url)

// A class shape drops method bodies and initializers. TypeScript 7 additionally accepts
// type parameters and return annotations on constructor and accessor updates.
function classFactory(ast: typeof import('tsrs/ast')) {
  return {
    ...ast.factory,
    updateConstructorDeclaration(node: ast.ConstructorDeclaration) {
      return ast.factory.updateConstructorDeclaration(node, node.modifiers, node.typeParameters, node.parameters, node.type)
    },
    updateGetAccessorDeclaration(node: ast.GetAccessorDeclaration) {
      return ast.factory.updateGetAccessorDeclaration(node, node.modifiers, node.name, node.typeParameters, node.parameters, node.type)
    },
    updateSetAccessorDeclaration(node: ast.SetAccessorDeclaration) {
      return ast.factory.updateSetAccessorDeclaration(node, node.modifiers, node.name, node.typeParameters, node.parameters, node.type)
    },
    updatePropertyDeclaration(node: ast.PropertyDeclaration) {
      return ast.factory.updatePropertyDeclaration(node, node.modifiers, node.name, node.postfixToken, node.type)
    },
    updateMethodDeclaration(node: ast.MethodDeclaration) {
      return ast.factory.updateMethodDeclaration(
        node, node.modifiers, node.asteriskToken, node.name, node.postfixToken, node.typeParameters, node.parameters, node.type,
      )
    },
  }
}

/**
 * Keep native source identity intact through checker queries and signature printing.
 * @param file - source owned by the current native program.
 * @returns the same tree with the analyzer's static type.
 */
export function adaptSourceFile(file: import('typescript7/ast').SourceFile): ts.SourceFile {
  return file as unknown as ts.SourceFile
}

interface Substitution {
  substituteNode(hint: number, node: ast.Node): ast.Node
}

/**
 * Bind the syntax subset used by Typert to one open native API session.
 * @param api - session owning the source files and native printer.
 * @returns analyzer syntax operations, with TypeScript 7 node kinds.
 */
export function nativeSyntax(api: API): typeof ts {
  // Both native packages use the same AST protocol but have nominally distinct types.
  const session = api as unknown as import('tsrs/sync').API
  const rust = session instanceof RustAPI
  const ast = load(rust ? 'tsrs/ast' : 'typescript7/ast') as typeof import('tsrs/ast')
  const sdk = load(rust ? 'tsrs/sync' : 'typescript7/sync') as typeof import('tsrs/sync')
  const { ElementFlags, EmitFlags, IndexKind, NewLineKind, NodeBuilderFlags, SymbolFlags, TypeFlags, TypeFormatFlags } = sdk
  return {
    ...ast,
    factory: classFactory(ast),
    ElementFlags, IndexKind, NodeBuilderFlags, SymbolFlags, TypeFlags, TypeFormatFlags,
    EmitHint: { Unspecified: 0 },
    NewLineKind: { LineFeed: NewLineKind.LF },
    isAccessor: ast.isAccessorDeclaration,
    isClassLike: ast.isClassLikeDeclaration,
    isMethodSignature: ast.isMethodSignatureDeclaration,
    isParameter: ast.isParameterDeclaration,
    isPropertySignature: ast.isPropertySignatureDeclaration,
    isStringLiteralLike: ast.isStringLiteralLikeNode,
    isTypeAssertionExpression: ast.isTypeAssertion,
    forEachChild: <T>(node: ast.Node, visitor: (child: ast.Node) => T) => node.forEachChild(visitor),
    getModifiers: (node: ast.CanHaveModifiers) => node.getModifiers(),
    getDecorators: (node: ast.CanHaveDecorators) => node.modifiers?.filter(ast.isDecorator),
    createSourceFile(file: string, text: string) {
      // These detached syntax scans need no checker handles after decoding.
      using retained = session.createSourceFile(file, text)
      return retained.sourceFile
    },
    createPrinter(options?: ts.PrinterOptions, hooks?: Substitution) {
      return {
        printNode(hint: number, source: ast.Node) {
          // The SDK printer takes a tree rather than substitution callbacks. Visit only
          // for linked signatures, leaving declarations on the direct printer path.
          function visit(node: ast.Node): ast.Node {
            if (hooks && ast.isIdentifier(node)) return hooks.substituteNode(hint, node)
            return ast.visitEachChild(node, visit)
          }
          const node = hooks ? visit(source) : source
          if (!options?.removeComments) return session.printer.printNode(node)
          const emitContext = session.printer.createEmitContext()
          emitContext.setEmitFlags(node, EmitFlags.NoComments | EmitFlags.NoNestedComments)
          return session.printer.printNode(node, { emitContext })
        },
      }
    },
  } as unknown as typeof ts
}
