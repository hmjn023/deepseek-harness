/** Workspace input and output ownership for the two tsdown passes. */
import { existsSync, globSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import type { UserConfigExport } from 'tsdown'
import { packageNameOf } from './source-parse-uses.ts'
import { workspacePackageGlobs } from './workspace-package-globs.ts'

export type BuildFace = 'host' | 'client'

/** Paths are repository-relative. Dependencies may pass through packages that emit nothing on this face. */
export interface BuildImpact {
  packages: string[]
  targets(): Promise<string[]>
  dependents(changed: Iterable<string>): string[]
  affected(changed: Iterable<string>, browserOnly?: boolean): Promise<string[]>
}

interface Manifest {
  name: string
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

const manifests = ['packages/*/*/package.json', 'vendor/*/package.json', 'vendor/im/*/package.json',
  'apps/cli/package.json', 'apps/desktop-host/package.json']

async function emits(root: string, dir: string, face: BuildFace): Promise<boolean> {
  if (dir === 'apps/desktop-host' && face === 'client') return false
  const path = join(root, dir, 'tsdown.config.ts')
  if (!existsSync(path)) return face === 'host'
  const loaded = await import(pathToFileURL(path).href) as { default: UserConfigExport }
  const config = await loaded.default
  const value = typeof config === 'function' ? await config({ env: { DSH_BUILD_FACE: face } }, { ci: false }) : config
  const configs = Array.isArray(value) ? value : [value]
  // Empty arrays and omitted entries inherit the workspace default. An explicit
  // empty string is the skip marker used by packages/client/tsdown.client.ts.
  return configs.length === 0 ? face === 'host'
    : configs.some(item => item.entry === undefined ? face === 'host' : item.entry !== '')
}

function projects(root: string, dir: string): Set<string> {
  const refs = new Set<string>()
  for (const name of ['tsconfig.json', 'tsconfig.host.json', 'tsconfig.client.json']) {
    const path = join(root, dir, name)
    if (!existsSync(path)) continue
    const { config, error } = ts.readConfigFile(path, ts.sys.readFile)
    if (error) throw new Error(`${path}: ${ts.flattenDiagnosticMessageText(error.messageText, '\n')}`)
    const project = config as { references?: { path: string }[] }
    for (const ref of project.references ?? []) {
      const target = posix.join(dir, ref.path.replaceAll('\\', '/'))
      refs.add(target.endsWith('.json') ? posix.dirname(target) : target)
    }
  }
  return refs
}

// A generated /remote entry, for example, can be imported without a project
// reference. Retain devDependencies used by source, excluding test-only links.
function sourceDependencies(path: string, candidates: string[]): Map<string, boolean> {
  const found = new Map<string, boolean>()
  const src = join(path, 'src')
  if (candidates.length === 0 || !existsSync(src)) return found
  for (const file of readdirSync(src, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !/\.[cm]?[jt]sx?$/.test(file.name)) continue
    const source = readFileSync(join(file.parentPath, file.name), 'utf8')
    if (!candidates.some(name => source.includes(name))) continue
    for (const entry of ts.preProcessFile(source, true, true).importedFiles) {
      const name = packageNameOf(entry.fileName)
      if (name && candidates.includes(name)) {
        // A browser-only edit cannot affect a Host-generated remote import.
        found.set(name, found.get(name) !== false && entry.fileName === name + '/remote')
      }
    }
  }
  return found
}

/**
 * Load both source graphs before selecting face outputs. A Host edit can change
 * the generated code consumed by a browser bundle several packages downstream.
 * @param root - Workspace directory.
 * @returns Stable package lists and reverse closures for changed files or directories.
 */
export function buildImpacts(root: string): Record<BuildFace, BuildImpact> {
  const packages = workspacePackageGlobs(globSync(manifests, { cwd: root })).sort()
  const owners = new Map<string, string>()
  const consumers = new Map<string, Set<string>>()
  const remoteOnly = new Map<string, Set<string>>()
  const metadata = new Map<string, Manifest>()
  for (const dir of packages) {
    const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) as Manifest
    if (!manifest.name || owners.has(manifest.name)) throw new Error(`Missing or duplicate workspace name in ${dir}`)
    owners.set(manifest.name, dir)
    consumers.set(dir, new Set())
    metadata.set(dir, manifest)
  }
  for (const [dir, manifest] of metadata) {
    const deps = projects(root, dir)
    const referenced = deps.size > 0
    for (const section of [manifest.dependencies, manifest.optionalDependencies, manifest.peerDependencies]) {
      for (const name of Object.keys(section ?? {})) {
        const owner = owners.get(name)
        if (owner) deps.add(owner)
      }
    }
    const candidates = Object.keys(manifest.devDependencies ?? {}).filter((name) => {
      const owner = owners.get(name)
      return owner && !deps.has(owner)
    })
    const used = referenced ? sourceDependencies(join(root, dir), candidates) : new Map(candidates.map(name => [name, false]))
    for (const [name, generated] of used) {
      const owner = owners.get(name)
      if (!owner) continue
      deps.add(owner)
      if (generated) {
        const readers = remoteOnly.get(owner) ?? new Set<string>()
        readers.add(dir)
        remoteOnly.set(owner, readers)
      }
    }
    for (const dep of deps) consumers.get(dep)?.add(dir)
  }
  // The shared Client preset imports workspace sources directly (asset and
  // module protocols). Their consumers span packages without manifest edges.
  const preset = join(root, 'packages/client/tsdown.client.ts')
  const shared = new Set<string>()
  if (existsSync(preset)) {
    for (const entry of ts.preProcessFile(readFileSync(preset, 'utf8')).importedFiles) {
      if (entry.fileName.startsWith('.')) shared.add(posix.join('packages/client', entry.fileName))
    }
  }
  const dependents = (changed: Iterable<string>, browserOnly = false): string[] => {
    const selected = new Set<string>()
    for (const file of changed) {
      const path = posix.normalize(file.replaceAll('\\', '/'))
      if (shared.has(path)) return [...packages]
      let dir = path
      while (!consumers.has(dir)) {
        const parent = posix.dirname(dir)
        // Shared inputs or removed package roots invalidate the whole graph.
        if (parent === dir) return [...packages]
        dir = parent
      }
      selected.add(dir)
      // This config enumerates previews across all packages at build time.
      if (dir.startsWith('packages/') && /\/(?:package\.json|docs\/preview(?:\.zh)?\.svg)$/.test(path)
        && consumers.has('packages/client/ui-plugin-manager')) selected.add('packages/client/ui-plugin-manager')
    }
    for (const dir of selected) {
      for (const consumer of consumers.get(dir) ?? []) {
        if (!browserOnly || !remoteOnly.get(dir)?.has(consumer)) selected.add(consumer)
      }
    }
    return [...selected].sort()
  }
  const select = (face: BuildFace): BuildImpact => {
    // Config factories may initialize plugins and read assets. Only evaluate
    // those in the reverse closure, after traversing non-emitting packages.
    async function targets(candidates: string[] = packages): Promise<string[]> {
      const enabled = await Promise.all(candidates.map(dir => emits(root, dir, face)))
      return candidates.filter((_, index) => enabled[index])
    }
    return {
      packages, targets, dependents,
      affected(changed, browserOnly) {
        return targets(dependents(changed, browserOnly))
      },
    }
  }
  return { host: select('host'), client: select('client') }
}
