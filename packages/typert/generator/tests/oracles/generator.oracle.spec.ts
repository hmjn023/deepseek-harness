import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import * as fc from 'fast-check'
import ts from 'typescript'
import { expect, it, onTestFinished } from 'vitest'
import { WorkspaceAnalyzer } from '../../src/compiler/analyzer.ts'
import { collectServices, CordisCatalogProjector, type CordisCatalogPolicy } from '../../src/cordis-catalog.ts'
import type { TypeDeclarationModel, TypeNodeModel } from '../../src/model/model.ts'
import { TypeGraphRenderer } from '../../src/model/renderer.ts'
import { fieldDeclaration } from '../../src/source/access.ts'

const location = { file: 'packages/core/probe/src/index.ts', line: 1, column: 1 }
function declaration(id: string): TypeDeclarationModel {
  return {
    id, name: id, package: '@fixture/probe', kind: 'interface', abstract: false, exported: true, tags: [],
    location, text: 'interface ' + id, typeParameters: [], extends: [], implements: [], members: [],
  }
}

type Graph = { roots: number[]; edges: number[][] }
const law = 'A declaration enters the closure once, in graph order, exactly when a root reaches it.'

function model({ roots, edges }: Graph) {
  const reached = new Set(roots)
  // Propagate one hop per pass. A simple path cannot exceed the vertex count.
  for (let pass = 0; pass < edges.length; pass++) {
    for (const from of [...reached]) for (const to of edges[from] ?? []) reached.add(to)
  }
  return [...reached].sort((a, b) => a - b).map(String)
}

const indices = fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 4 })
oracleProperty<Graph, string[]>({
  id: 'generator-declaration-closure',
  owns: ['packages/typert/generator/src/model/renderer.ts'],
  law: {
    statement: law,
    authority: 'packages/typert/generator/README.md#catalog-projection',
    limits: 'Four declarations with cyclic or repeated heritage references.',
  },
  histories: {
    arbitrary: fc.record({ roots: indices, edges: fc.array(indices, { minLength: 4, maxLength: 4 }) }),
    runs: 48, fixedSeeds: [1701],
    fixed: [{ name: 'cycle with an unreachable node', history: { roots: [2, 2], edges: [[2], [], [0, 3], []] } }],
  },
  model,
  driver({ roots, edges }, observe) {
    const declarations = edges.map((neighbors, i) => ({ ...declaration(String(i)), extends: neighbors.map(String) }))
    const nodes = declarations.map(({ id }): TypeNodeModel => ({
      kind: 'reference', name: id, id, target: { kind: 'declaration', symbol: id }, arguments: [],
    }))
    const renderer = new TypeGraphRenderer({ declarations, nodes })
    observe('closure', renderer.declarationClosureForTypes(roots.map(String)).map(d => d.id))
  },
  check: (_, trace, expected) => differs('closure', law, trace[0]?.value, expected) ?? pass,
})

it('renders a method type parameter using its declared name', () => {
  const renderer = new TypeGraphRenderer({
    nodes: [{ id: 'return', kind: 'reference', name: 'alias', arguments: [], target: { kind: 'type-parameter', parameter: 'slot' } }],
    declarations: [{
      ...declaration('Probe'),
      members: [{
        id: 'read', kind: 'method', name: 'read', text: 'read<Item>(): Item', tags: [], location,
        optional: false, readonly: false, async: false, abstract: false, static: false, visibility: 'public',
        signature: { typeParameters: [{ id: 'slot', name: 'Item', const: false }], parameters: [], returns: 'return' },
      }],
    }],
  })
  expect(renderer.renderType('return')).toBe('Item')
})

it('distinguishes stored fields from ordinary constructor parameters', () => {
  const code = 'class A { id = 0; constructor(readonly saved: number, input: number) {} }'
  const [node] = ts.createSourceFile('probe.ts', code, ts.ScriptTarget.Latest, true).statements
  if (!node || !ts.isClassDeclaration(node)) throw new Error('Missing class')
  const [field, ctor] = node.members
  if (!field || !ctor || !ts.isConstructorDeclaration(ctor)) throw new Error('Missing members')
  expect([field, ...ctor.parameters].map(member => fieldDeclaration(ts, member))).toEqual([true, true, false])
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'typert-oracle-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  cpSync(join(import.meta.dirname, '../fixtures/remote-model'), root, { recursive: true })
  return root
}

function edit(root: string, path: string, from: string, to: string) {
  const file = join(root, path)
  const source = readFileSync(file, 'utf8')
  expect(source).toContain(from)
  writeFileSync(file, source.replace(from, to))
}

const policy: CordisCatalogPolicy = {
  linkedTypePages: {}, foundationTypeNames: new Set(['Detail']), typeLinkExemptions: {},
  inheritedServices: [], inheritedEvents: [],
}

it('publishes only required services and checks their links and parameter documentation', () => {
  const root = fixture()
  cpSync(join(root, 'packages/domain'), join(root, 'packages/core/probe'), { recursive: true })
  edit(root, 'packages/core/probe/tsconfig.json', '../../tsconfig.base.json', '../../../tsconfig.base.json')
  writeFileSync(join(root, 'tsconfig.host.json'), JSON.stringify({
    extends: './tsconfig.base.json', files: [], references: [{ path: './packages/core/probe' }],
  }))
  edit(root, 'tsconfig.base.json', '"strict": true', '"strict": false, "strictNullChecks": false')
  edit(root, 'tsconfig.base.json', '"paths": {', '"paths": { "@deepseek-ai/cordis": ["./cordis.d.ts"],')
  writeFileSync(join(root, 'cordis.d.ts'), "declare module '@deepseek-ai/cordis' { export interface Context {} }")
  const path = location.file
  writeFileSync(join(root, path), `import '@deepseek-ai/cordis'
    export interface Detail { value: string }
    /** A read service. */
    export interface Probe {
      /**
       * Read the current value.
       * @returns the value.
       */
      read(): Detail
    }
    declare module '@deepseek-ai/cordis' {
      interface Context { probe: Probe; optional: Probe | undefined }
    }`)
  expect(collectServices(root, policy).map(service => service.key)).toEqual(['probe'])
  expect(() => collectServices(root, { ...policy, foundationTypeNames: new Set() })).toThrow("unclassified type 'Detail'")
  edit(root, path, '@returns', '@param removed - stale.\n       * @returns')
  expect(() => collectServices(root, policy)).toThrow('@param removed does not match any parameter')
}, 60_000)

it('rejects nested copies of the repository as catalog declaration sources', () => {
  const projector = new CordisCatalogProjector({ face: 'host', packages: [], graph: { declarations: [], nodes: [] } },
    [{ face: 'host', package: 'probe', name: 'Shadow', kind: 'interface', text: 'export interface Shadow {}',
      location: { ...location, file: 'archive/' + location.file } }], policy)
  const rendered = projector.renderRuntimeApi({ events: [], services: [{
    key: 'probe', type: 'Probe', abstract: false, doc: 'A probe.', source: location.file,
    methods: [{ signature: 'read(): Shadow', jsDoc: '' }],
  }] })
  expect(rendered).not.toContain('export interface Shadow')
})

const remote = 'packages/remote/src/index.ts'
function analyze(root: string) {
  return new WorkspaceAnalyzer({ root, faces: ['host'], checkDiagnostics: false }).analyze().faces[0]
}

it('rejects duplicate wire fields, malformed context maps, and unresolved generic payloads', () => {
  const root = fixture()
  edit(root, remote, 'rename(request:', 'rename(agentId: string, request:')
  expect(() => analyze(root)).toThrow('wire field agentId conflicts with a method parameter')
  edit(root, remote, 'rename(agentId: string, request:', 'rename(request:')
  edit(root, remote, 'class GoalService extends', 'class GoalService<T> extends')
  edit(root, remote, 'rename(request: RenameGoalRequest)', 'rename(request: T)')
  expect(() => analyze(root)).toThrow('Remote boundary contains an unresolved type parameter')
  edit(root, 'packages/domain/src/index.ts', 'agent: TypertContext<', 'agent(): TypertContext<')
  expect(() => analyze(root)).toThrow('TypertContextMap entries must be required properties')
}, 60_000)

it('merges object intersection fields before closing the wire codec', () => {
  const root = fixture()
  edit(root, remote, 'rename(request: RenameGoalRequest)', 'rename(request: RenameGoalRequest & { order: number })')
  const face = analyze(root)
  const endpoints = face?.packages.flatMap(pkg => pkg.invocations)
  const type = endpoints?.find(endpoint => endpoint.method === 'rename')?.parameters[0]?.boundary.codecType
  const node = face?.graph.nodes.find(item => item.id === type)
  if (node?.kind !== 'object') throw new Error('Expected one merged request object')
  expect(node.members.map(member => member.name).sort()).toEqual(['order', 'ref', 'title'])
}, 60_000)

it('indexes members reached through a signature outside the selected package', () => {
  const root = fixture()
  edit(root, 'packages/domain/src/index.ts', 'class Agent {', 'class Agent { label(): string { return this.id }')
  const [snapshot] = new WorkspaceAnalyzer({
    root, packages: ['@fixture/remote'], faces: ['host'], checkDiagnostics: false,
  }).analyzeSources()
  const agent = snapshot?.declarations.find(d => d.name === 'Agent' && d.package === '@fixture/domain')
  if (!agent) throw new Error('Agent missing from referenced types')
  expect(snapshot?.declarations.find(d => d.owner === agent.id && d.name === 'label')?.signature).toBe('label(): string')
}, 60_000)

it('preserves the primitive operand of a length-constrained string in the wire codec', () => {
  const root = fixture()
  edit(root, remote, 'rename(request: RenameGoalRequest)', 'rename(request: string & { readonly length: 3 })')
  edit(root, remote, 'request.title.length', 'request.length')
  const face = analyze(root)
  const endpoints = face?.packages.flatMap(pkg => pkg.invocations)
  const type = endpoints?.find(endpoint => endpoint.method === 'rename')?.parameters[0]?.boundary.codecType
  const node = face?.graph.nodes.find(item => item.id === type)
  if (node?.kind !== 'intersection') throw new Error('Expected a string intersection')
  const parts = node.types.map(id => face?.graph.nodes.find(item => item.id === id))
  expect(parts).toContainEqual(expect.objectContaining({ kind: 'keyword', name: 'string' }))
  expect(parts).toContainEqual(expect.objectContaining({ kind: 'object', members: [expect.objectContaining({ name: 'length' })] }))
}, 60_000)
