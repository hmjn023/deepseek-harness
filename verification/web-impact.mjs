/** Browser test owners. Keep the include globs in sync with vitest.web.config.ts (checked in web-impact.test.mjs). */
import { existsSync, globSync, readFileSync } from 'node:fs'
import { join, posix, sep } from 'node:path'

export const webTestGlobs = [
  'apps/web/tests/**/*.e2e.ts',
  'apps/web/tests/**/*.snapshot.ts',
  'packages/experimental/inspector/tests/client-browser.e2e.ts',
  'packages/client/ui-device-info/tests/built-lib.e2e.ts',
]

const unix = path => path.split(sep).join('/')
const read = (root, file) => readFileSync(join(root, file), 'utf8')
const owner = file => file.match(/^packages\/[^/]+\/[^/]+(?=\/)/)?.[0]

function addReader(readers, dependency, file) {
  if (!readers.has(dependency)) readers.set(dependency, new Set())
  readers.get(dependency).add(file)
}

function closure(readers, seeds) {
  const result = new Set(seeds)
  for (const dependency of result) {
    for (const reader of readers.get(dependency) ?? []) result.add(reader)
  }
  return result
}

// Test modules import fixtures across workspace boundaries. Walk relative imports from Web roots
// only, leaving runtime package relationships to the Cordis bundle graph.
async function testGraph(root, files) {
  const { parseSync } = await import('vite')
  const readers = new Map()
  const sources = new Map()
  const pending = new Set(files)
  for (const file of pending) {
    const text = read(root, file)
    sources.set(file, text)
    const { module, errors } = parseSync(file, text)
    if (errors.length) throw new Error('Cannot inspect Web test imports in ' + file)
    const paths = [
      ...module.staticImports.map(entry => entry.moduleRequest.value),
      ...module.staticExports.flatMap(entry => entry.entries.map(item => item.moduleRequest?.value)),
      ...module.dynamicImports.map(({ moduleRequest: { start, end } }) => text.slice(start + 1, end - 1)),
    ]
    for (const path of paths) {
      if (!path?.startsWith('.')) continue
      const dependency = posix.join(posix.dirname(file), path)
      if (dependency.startsWith('../')) continue
      addReader(readers, dependency, file)
      if (dependency.includes('/tests/') && /\.[cm]?[jt]sx?$/.test(dependency) && existsSync(join(root, dependency))) pending.add(dependency)
    }
  }
  return { readers, sources }
}

function workspace(root) {
  const readers = new Map()
  const manifests = new Map()
  for (const file of globSync('packages/*/*/package.json', { cwd: root })) {
    const manifest = JSON.parse(read(root, file))
    const dir = owner(unix(file))
    manifests.set(dir, manifest)
    for (const dep of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies })) {
      addReader(readers, dep, manifest.name)
    }
  }
  return { readers, manifests }
}

// The scaffold loads base and web-app dynamically in most cases. Only narrow the
// runtime graph when a separate bundle has identifiable consumers in the suite.
function bundleConsumers({ readers, manifests }, sources, dir) {
  if (!manifests.has(dir)) return []
  const names = closure(readers, [manifests.get(dir).name])
  const affected = [...manifests].filter(([, pkg]) => names.has(pkg.name))
  if (affected.some(([path]) => path.startsWith('packages/bundle/') || path === 'packages/client/web')) return []
  const bundles = affected.filter(([, pkg]) => pkg.dsh?.bundle)
  if (!bundles.length) return []
  const references = affected.flatMap(([path, pkg]) => [path, pkg.name])
  // A direct mention of an implementation does not account for another
  // bundle that loads it without a literal reference from a test.
  if (bundles.some(([path, pkg]) => ![...sources.values()].some(text => text.includes(path) || text.includes(pkg.name)))) return []
  const consumers = []
  const catalog = []
  for (const [file, text] of sources) {
    if (names.has(manifests.get(owner(file))?.name) || references.some(value => text.includes(value))) consumers.push(file)
    if (text.includes('@deepseek-ai/dsh-official-bundles')) catalog.push(file)
  }
  return consumers.length ? [...consumers, ...catalog] : []
}

function relevant(file) {
  if (/^(?:verification|docs|\.agents)\//.test(file)) return false
  if (/(?:^|\/)README(?:\.zh\.md|\.md|\.i18n\.yaml)$/.test(file) && !file.includes('/tests/')) return false
  if (/^[^/]+\.md$/.test(file)) return false
  return !/\.spec\.[cm]?[jt]sx?$/.test(file)
}

/**
 * Plan the replay lane from repository-relative paths. The result includes serial owners and
 * unsliced paths. The runner retains responsibility for project ordering and slice expansion.
 * Unmapped runtime changes widen the entire plan, including mixed changes.
 * @param root - Workspace directory.
 * @param changedPaths - Repository-relative paths, including removed paths.
 * @param complete - Include every Web project.
 * @returns Selected Web files, inventory size and selection reasons.
 */
export async function webImpact(root, changedPaths, complete = false) {
  const files = globSync(webTestGlobs, { cwd: root, exclude: ['**/node_modules/**'] }).map(unix).sort()
  const reasons = []
  const full = reason => ({ files, total: files.length, reasons: [...reasons, 'Full Web: ' + reason] })
  if (complete) return full('requested')
  const changes = [...new Set(changedPaths)].filter(relevant)
  const seeds = new Set()
  let graph
  let packages
  const visited = new Set()
  for (const file of changes) {
    if (!existsSync(join(root, file))) return full('deleted or missing ' + file)
    if (file.includes('/tests/')) {
      graph ??= await testGraph(root, files)
      if (graph.sources.has(file) || graph.readers.has(file)) {
        seeds.add(file)
        reasons.push('Web test or imported helper: ' + file)
        continue
      }
      // Snapshots and overlays are passed to filesystem APIs rather than imported.
      const fixture = file.match(/^apps\/web\/tests\/((?:snapshots|expected|fixtures(?:\/plugins)?)\/[^/]+)\//)?.[1]
      const reference = fixture ?? posix.basename(file)
      const matches = [...graph.sources].filter(([, text]) => text.includes(reference))
      if (!matches.length) return full('unmapped test input ' + file)
      for (const [source] of matches) seeds.add(source)
      reasons.push('Web fixture: ' + file)
      continue
    }
    const dir = owner(file)
    if (!dir || !file.startsWith(dir + '/src/') || file.endsWith('.d.ts')) return full('shared or unclassified ' + file)
    if (visited.has(dir)) continue
    visited.add(dir)
    packages ??= workspace(root)
    graph ??= await testGraph(root, files)
    const consumers = bundleConsumers(packages, graph.sources, dir)
    if (!consumers.length) return full('shared or unclassified ' + dir)
    for (const source of consumers) seeds.add(source)
    reasons.push('Web bundle consumers: ' + dir)
  }
  if (!graph) return { files: [], total: files.length, reasons: ['No Web changes'] }
  const selected = closure(graph.readers, seeds)
  return { files: files.filter(file => selected.has(file)), total: files.length, reasons }
}
