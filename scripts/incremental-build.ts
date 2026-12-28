/** Reuse generated contracts and workspace bundles only after a successful build of the same workspace. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  isComputedPropertyName, isExpressionWithTypeArguments, isImportTypeNode, isModuleDeclaration,
  isTypeQueryNode, isTypeReferenceNode, type Node,
} from 'tsrs/ast'
import type { API } from 'tsrs/sync'
import { buildImpacts } from './build-impact.ts'
import type { Gate } from './run-gates.ts'
import { buildConfig, planningSession } from './ts-project.ts'
import { typertContributors } from './typert-contributors.ts'
import { outputDigests } from './verify-compiler-parity.ts'

type Selection = Record<'host-typert' | 'host-bundle' | 'client-bundle', string[]> & {
  reuseDesktop?: boolean
  reuseWeb?: boolean
}
interface Inputs {
  shared: string
  sources: Record<string, string>
  ambient: Record<string, { hash: string; references: boolean }>
  signatures: Record<string, string>
  shell: string
}

function digest(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex')
}

type Session = ReturnType<typeof planningSession>

function referencesPayload(node: Node): boolean {
  return isTypeReferenceNode(node) || isTypeQueryNode(node) || isExpressionWithTypeArguments(node)
    || isComputedPropertyName(node) || isImportTypeNode(node) || !!node.forEachChild(referencesPayload)
}

function inputs(
  root: string,
  compiler: string,
  environment: Readonly<Record<string, string | undefined>>,
  session: Session,
  previous?: Partial<Inputs>,
): Inputs {
  const { DSH_CLIENT_GIT_DIRTY: dirty, ...values } = environment
  const shared = createHash('sha256').update(JSON.stringify([
    process.version, process.platform, process.arch, process.env.NODE_ENV, process.env.DSH_TYPERT_BACKEND,
    compiler, Object.entries(values).sort(),
    Object.entries(process.env).filter(([key]) => key.startsWith('TSDOWN_')).sort(),
  ]))
  const sources: Record<string, string> = {}
  const ambient: Inputs['ambient'] = {}
  const signatures: Inputs['signatures'] = {}
  const pending: { file: string; source: string }[] = []
  // Hash isolated declarations once per source revision. Inference that requires
  // a checker produces diagnostics and must invalidate on any source edit.
  function flush() {
    if (!pending.length) return
    const api = session.compiler
    const results = api.batch(...pending.map(({ file, source }) =>
      api.transpileDeclaration.gen(source, { fileName: file, reportDiagnostics: true })))
    for (const [i, { file }] of pending.entries()) {
      const result = results[i]
      if (result && !result.diagnostics?.length) signatures[file] = digest(result.outputText)
    }
    pending.length = 0
  }
  // Include untracked source edits. Build products and package manager trees are ignored by Git.
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  }).split('\0').sort()
  for (const file of files) {
    if (!file || (file.includes('/') && !/^(apps|packages|vendor|scripts|native|patches)\//.test(file))) continue
    const path = join(root, file)
    if (!existsSync(path)) continue
    const data = readFileSync(path)
    const hash = digest(data)
    if (!/^(?:apps\/[^/]+|packages\/[^/]+\/[^/]+|vendor\/(?:im\/)?[^/]+)\/src\//.test(file)
      || file.startsWith('packages/typert/generator/') || /\.d\.[cm]?ts$/.test(file)) {
      shared.update(JSON.stringify([file, hash]))
      continue
    }
    // The first edit in a clean checkout changes the public badge wherever this define is read.
    sources[file] = data.includes('DSH_CLIENT_GIT_DIRTY') ? digest(hash + String(dirty)) : hash
    if (!/\.[cm]?tsx?$/.test(file)) continue
    const unchanged = previous?.sources?.[file] === sources[file]
    const signature = unchanged ? previous?.signatures?.[file] : undefined
    signatures[file] = signature ?? ''
    if (signature === undefined) {
      pending.push({ file, source: data.toString() })
      if (pending.length === 64) flush()
    }
    // Ambient contributions cross the workspace dependency graph. Include their text
    // in the shared key so ordinary implementation changes can still be local.
    if (data.includes('declare')) {
      const cached = unchanged ? previous?.ambient?.[file] : undefined
      if (cached && typeof cached === 'object') ambient[file] = cached
      else {
        using lease = session.compiler.createSourceFile(path, data.toString())
        const declarations = lease.sourceFile.statements.filter(isModuleDeclaration)
        ambient[file] = {
          hash: declarations.length ? digest(JSON.stringify(declarations.map(node => node.getText()))) : '',
          references: declarations.some(referencesPayload),
        }
      }
      if (ambient[file]?.hash) shared.update(JSON.stringify([file, ambient[file]]))
    }
  }
  flush()
  // Vite reads ignored dotenv files and public environment variables outside Git.
  const shell = createHash('sha256').update(JSON.stringify([dirty, Object.entries(process.env)
    .filter(([key]) => key.startsWith('VITE_')).sort()]))
  for (const dir of ['', 'apps/web', 'apps/desktop']) {
    for (const name of ['.env', '.env.local', '.env.production', '.env.production.local']) {
      const path = join(root, dir, name)
      if (existsSync(path)) shell.update(JSON.stringify([dir, name, digest(readFileSync(path))]))
    }
  }
  return { shared: shared.digest('hex'), sources, ambient, signatures, shell: shell.digest('hex') }
}

function outputs(root: string): string {
  return digest(JSON.stringify([...outputDigests(root)]))
}

function webDigest(root: string): string | undefined {
  const dir = join(root, 'apps/web/dist')
  if (!existsSync(join(dir, 'index.html'))) return
  const hash = createHash('sha256')
  for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory()).map(entry => join(entry.parentPath, entry.name)).sort()) {
    hash.update(JSON.stringify([relative(dir, file), digest(readFileSync(file))]))
  }
  return hash.digest('hex')
}

// A split project compiles its browser-only sources after the Host pass.
// Shared files and packages without both configs stay in both graphs.
function hostSources(root: string, changed: string[], api: API): string[] {
  const projects = new Map<string, Set<string>>()
  function included(dir: string, face: string, file: string): boolean | undefined {
    const config = join(dir, 'tsconfig.' + face + '.json')
    let files = projects.get(config)
    if (!files) {
      if (!existsSync(config)) return
      const parsed = buildConfig(api, config)
      if (parsed.errors.length) return
      files = new Set(parsed.fileNames.map(name => relative(root, name).replaceAll('\\', '/')))
      projects.set(config, files)
    }
    return files.has(file)
  }
  return changed.filter((file) => {
    if (!file.includes('/src/client/') || !/\.tsx?$/.test(file)) return true
    const dir = join(root, file.slice(0, file.indexOf('/src/')))
    return included(dir, 'host', file) !== false || included(dir, 'client', file) !== true
  })
}

async function select(root: string, previous: Inputs, next: Inputs, session: Session, web?: string): Promise<Selection | undefined> {
  const files = Object.keys(next.sources)
  if (files.length !== Object.keys(previous.sources).length || files.some(file => !Object.hasOwn(previous.sources, file))) return
  const edits = files.filter(file => previous.sources[file] !== next.sources[file])
  const changed = edits.filter(file => !file.startsWith('apps/web/src/'))
  if (!changed.length) {
    const plan: Selection = { 'host-typert': [], 'host-bundle': [], 'client-bundle': [] }
    // Desktop inlines workspace outputs, but never the Web entry. Its lib is
    // already covered by the workspace digest. Vite writes to a separate tree.
    if (previous.shell === next.shell) {
      plan.reuseDesktop = true
      if (!edits.length && web && web === webDigest(root)) plan.reuseWeb = true
    }
    return plan
  }
  const { host, client } = buildImpacts(root, session.compiler)
  const hostChanges = hostSources(root, changed, session.compiler)
  // A merged map's readers need not import the package contributing a field.
  // Follow ordinary dependencies up to any contributing package, then rebuild
  // all readers and their bundles if the payload could have changed.
  const definitions = hostChanges.filter(file => !next.signatures[file] || previous.signatures[file] !== next.signatures[file])
  if (definitions.length) {
    const owners = new Set(host.dependents(definitions))
    if (Object.entries(next.ambient).some(([file, item]) =>
      item.references && owners.has(file.slice(0, file.indexOf('/src/'))))) return
  }
  const affected = new Set(host.dependents(hostChanges))
  const names = [...typertContributors(root)]
    .filter(([, owner]) => affected.has(relative(root, owner.dir).replaceAll('\\', '/')))
    .map(([name]) => name)
  return {
    'host-typert': names,
    'host-bundle': await host.affected(hostChanges),
    'client-bundle': await client.affected(changed, !hostChanges.length),
  }
}

/**
 * Preserve all compiler and serial dependencies across steps that have no work.
 * @param gates - Full artifact or complete build graph.
 * @param selection - Exact contributor names and bundle directories, omitted for a full build.
 * @returns Gates with scoped commands and transitive prerequisites.
 */
export function narrowGates(gates: Gate[], selection?: Selection): Gate[] {
  const skipped = new Map<string, string[]>()
  const result: Gate[] = []
  for (const gate of gates) {
    const needs = gate.needs?.flatMap(id => skipped.get(id) ?? [id]) ?? []
    const next = { ...gate, needs: [...new Set(needs)], env: { ...gate.env, DSH_BUILD_DIRS: undefined as string | undefined } }
    if ((gate.id === 'desktop-bundle' && selection?.reuseDesktop) || (gate.id === 'web' && selection?.reuseWeb)) {
      skipped.set(gate.id, next.needs)
      continue
    }
    if (selection && (gate.id === 'host-typert' || gate.id === 'host-bundle' || gate.id === 'client-bundle')) {
      const targets = selection[gate.id]
      if (!targets.length) {
        skipped.set(gate.id, next.needs)
        continue
      }
      if (gate.id === 'host-typert') next.args = [...gate.args, ...targets.flatMap(name => ['--package', name])]
      else next.env.DSH_BUILD_DIRS = JSON.stringify(targets)
    }
    result.push(next)
  }
  return result
}

/**
 * Consume the last checkpoint before starting work. A failed build cannot authorize reuse.
 * @param root - Repository root.
 * @param compiler - Selected compiler description.
 * @param environment - Resolved public client values.
 * @param api - native session borrowed during selection only.
 * @returns Optional gate selection and a checkpoint writer for the successful build.
 */
export async function incrementalBuild(
  root: string,
  compiler: string,
  environment: Readonly<Record<string, string | undefined>>,
  api?: API,
) {
  const path = join(root, '.dsh-build/incremental.json')
  let before: Inputs | undefined
  let selection: Selection | undefined
  try {
    using session = planningSession(root, api)
    const checkpoint = existsSync(path)
      ? JSON.parse(readFileSync(path, 'utf8')) as { inputs: Inputs; outputs: string; web?: string }
      : undefined
    // Older checkpoints cached only declaration text and cannot prove payload stability.
    const prior = checkpoint?.inputs.signatures ? checkpoint : undefined
    before = inputs(root, compiler, environment, session, prior?.inputs)
    if (prior && prior.inputs.shared === before.shared && prior.outputs === outputs(root)) {
      selection = await select(root, prior.inputs, before, session, prior.web)
    }
  } catch (error) {
    console.warn('build: using full graph', error)
  }
  rmSync(path, { force: true })
  if (selection) console.log('build: incremental', Object.entries(selection).map(([id, list]) => id + '=' + String(Array.isArray(list) ? list.length : list)).join(' '))
  return {
    selection,
    record(this: void) {
      if (!before) return
      try {
        // The plan has been disposed before compilation. Recheck with a fresh lazy session.
        using session = planningSession(root)
        const hash = outputs(root)
        if (JSON.stringify(before) === JSON.stringify(inputs(root, compiler, environment, session, before))) {
          writeFileSync(path, JSON.stringify({ inputs: before, outputs: hash, web: webDigest(root) }))
        }
      } catch (error) {
        console.warn('build: skipping incremental checkpoint', error)
      }
    },
  }
}
