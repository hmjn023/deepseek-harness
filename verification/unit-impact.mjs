import { globSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { unitTestGlobs, unitProjectExcludes } from '../scripts/vitest-unit-projects.ts'

export const workflow = /^\.github\/workflows\/[^/]+\.ya?ml$/

function paths(root, patterns) {
  return globSync(patterns, { cwd: root, exclude: ['**/node_modules/**'] })
    .map(file => file.replaceAll('\\', '/')).sort()
}

function owner(file) {
  return file.match(/^(packages\/[^/]+\/[^/]+|vendor\/im\/[^/]+|vendor\/[^/]+|apps\/[^/]+|website)\//)?.[1]
}

// A test-only devDependency makes the consuming package's tests relevant, but
// propagating from there through its consumers creates cycles across unrelated tests.
async function workspaceImpact(root, changed) {
  const { buildImpacts } = await import('../scripts/build-impact.ts')
  const { host } = buildImpacts(root)
  const manifests = new Map()
  const sources = new Set(paths(root, ['apps/*/package.json', 'website/package.json']))
  for (const dir of host.packages) sources.add(dir + '/package.json')
  for (const path of sources) {
    manifests.set(posix.dirname(path), JSON.parse(readFileSync(join(root, path), 'utf8')))
  }
  const owners = new Set(changed.map(owner))
  if ([...owners].some(dir => !manifests.has(dir))) return null
  const inputs = changed.filter(file => host.packages.includes(owner(file)))
  const runtime = new Set([...owners, ...host.dependents(inputs)])
  const names = new Set([...runtime].map(dir => manifests.get(dir).name))
  const tests = new Set(runtime)
  for (const [dir, pkg] of manifests) {
    const deps = { ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies, ...pkg.devDependencies }
    if (Object.keys(deps).some(name => names.has(name))) tests.add(dir)
  }
  return { names, runtime, tests }
}

// Repository scripts have no per-file manifest. Follow literal references, including
// dynamic imports and subprocess paths. Unmapped script edits require the full lane.
function scriptImpact(root, edits, tests, workspace, inventory) {
  const reverse = new Map()
  const affected = new Set([...edits, ...tests])
  const inputs = new Set(paths(root, ['scripts/**/*.{ts,tsx,js,mjs,cjs}', 'vitest.config.ts', 'vitest.shared.ts']))
  if (edits.length || tests.length) {
    for (const file of inventory) inputs.add(file)
  }
  if (tests.length) {
    // Specs can export fixtures through intermediate test helpers.
    const helpers = unitTestGlobs.map(glob => glob.replace(/\.spec\./, '.'))
    for (const file of paths(root, helpers)) inputs.add(file)
  }
  for (const file of inputs) {
    const source = readFileSync(join(root, file), 'utf8')
    if (!tests.length && !file.startsWith('scripts/') && !source.includes('scripts/')) continue
    for (const [, imported, ref] of source.matchAll(/(?:(\bimport|\bfrom|\brequire)\s*\(?\s*)?['"`]([@.\w/-]+)['"`]/g)) {
      let path = ref.startsWith('.') ? posix.join(posix.dirname(file), ref) : ref
      if (ref.startsWith('.') && !inputs.has(path)) {
        const base = path.replace(/\.jsx?$/, '')
        path = [base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx'].find(input => inputs.has(input)) ?? path
      }
      if (path.startsWith('scripts/') || (tests.length && path.includes('/tests/'))) {
        if (!reverse.has(path)) reverse.set(path, new Set())
        reverse.get(path).add(file)
      } else if (imported && workspace) {
        const name = ref.split('/').slice(0, ref.startsWith('@') ? 2 : 1).join('/')
        if (workspace.names.has(name) || workspace.runtime.has(owner(path))) affected.add(file)
      }
    }
  }
  for (const file of affected) {
    for (const importer of reverse.get(file) ?? []) affected.add(importer)
  }
  if (affected.has('vitest.config.ts') || affected.has('vitest.shared.ts')) return null
  if (!edits.length) return affected
  const covered = new Set(inventory.filter(file => affected.has(file)))
  for (const file of covered) {
    for (const input of affected) {
      if (reverse.get(input)?.has(file)) covered.add(input)
    }
  }
  return edits.every(file => covered.has(file)) ? affected : null
}

/**
 * Select unit files for repo-relative paths, including both sides of renames.
 * @param root - Absolute repository root.
 * @param changedPaths - Tracked changes and untracked inputs.
 * @param platform - Host platform used by Vitest.
 * @param full - Include the complete enabled inventory.
 * @returns Sorted test files, enabled inventory size and selection reasons.
 */
export async function unitImpact(root, changedPaths, platform = process.platform, full = false) {
  const excluded = new Set(paths(root, unitProjectExcludes(platform)))
  const specs = new Set(paths(root, unitTestGlobs))
  const inventory = [...specs].filter(file => !excluded.has(file))
  const total = inventory.length
  const all = reason => ({ files: inventory, total, reasons: [reason] })
  if (full) return all('Full verification requested')
  const selected = new Set()
  const changed = []
  const scripts = []
  const tests = []
  let workflowChanged = false
  for (const path of changedPaths) {
    const file = posix.normalize(path.replaceAll('\\', '/'))
    if (/^(verification|docs)\//.test(file) || /(?:^|\/)README(?:\.zh)?\.md$/.test(file)) continue
    if (workflow.test(file)) {
      workflowChanged = true
      continue
    }
    if (specs.has(file)) {
      tests.push(file)
      continue
    }
    if (file.startsWith('apps/web/tests/') || /\/tests\/.*\.(e2e|snapshot)\.ts$/.test(file)) tests.push(file)
    else if (file.startsWith('scripts/')) scripts.push(file)
    else if (owner(file)) changed.push(file)
    else if (!/^[^/]+\.md$/.test(file)) return all('Shared or unrecognized unit input: ' + file)
  }
  const reasons = []
  if (changed.length || scripts.length || tests.length) {
    const workspace = changed.length ? await workspaceImpact(root, changed) : undefined
    if (workspace === null) return all('Removed or unrecognized workspace owner')
    const affected = scriptImpact(root, scripts, tests, workspace, inventory)
    if (!affected) return all('Shared Vitest dependency or unmapped script')
    if (workspace) reasons.push(workspace.tests.size + ' workspace owners and consumers')
    if (tests.length) reasons.push(tests.length + ' test inputs checked for unit references')
    if (scripts.length) reasons.push(scripts.length + ' script inputs')
    for (const file of inventory) {
      if (workspace?.tests.has(owner(file)) || affected.has(file)) selected.add(file)
    }
  }
  if (workflowChanged) {
    // Some specs build paths dynamically or inspect multiple reusable workflows together.
    for (const file of inventory) {
      const source = readFileSync(join(root, file), 'utf8')
      if (/\.github[/'",\s]+workflows\b/.test(source) || /-workflow\.spec\.ts$/.test(file)) selected.add(file)
    }
    reasons.push('Workflow configuration tests')
  }
  return { files: [...selected].sort(), total, reasons }
}
