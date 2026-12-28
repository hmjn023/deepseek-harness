/** Plan local verification against Git, keeping the selection ref independent of the historical measurements. */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { join } from 'node:path'
import { WEB_SNAPSHOT_POOL_PROJECTS, WEB_SNAPSHOT_SERIAL_FILES, WEB_SNAPSHOT_SERIAL_PROJECT } from '../scripts/web-snapshot-projects.ts'

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 ** 2, stdio: ['ignore', 'pipe', 'pipe'] })
}

function commit(root, ref) {
  return git(root, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim()
}

/**
 * Take the union of staged, unstaged and untracked paths. Renames include the old owner.
 * @param root - Repository root.
 * @param ref - Git ref to compare to the working tree.
 * @returns The resolved ref and unique relative paths.
 */
export function changes(root, ref) {
  const sha = commit(root, ref)
  const files = [
    git(root, 'diff', '--no-renames', '--name-only', '-z', sha, '--'),
    git(root, 'ls-files', '--others', '--exclude-standard', '-z'),
  ].flatMap(output => output.split('\0').filter(Boolean))
  return { sha, files: [...new Set(files)].sort() }
}

/**
 * Ignore the verification command itself when no other manifest fields changed.
 * @param root - Repository root.
 * @param sha - Resolved comparison commit.
 * @param files - Changed paths.
 * @returns Paths affecting product test selection.
 */
export function productInputs(root, sha, files) {
  if (!files.includes('package.json') || !existsSync(join(root, 'package.json'))) return files
  const before = JSON.parse(git(root, 'show', sha + ':package.json'))
  const after = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  for (const pkg of [before, after]) delete pkg.scripts?.['verify:diff']
  if (!isDeepStrictEqual(before, after)) return files
  return files.filter(file => file !== 'package.json')
}

/**
 * Match the full source tree of an ancestor, including the dependency lockfile. A moved master or unavailable history leaves failures unclassified.
 * @param root - Repository root.
 * @param ref - Optional explicit historical ref.
 * @returns A compatible record or a diagnostic.
 */
export function baseline(root, ref) {
  let sha
  try {
    sha = commit(root, ref ?? 'origin/master')
    git(root, 'merge-base', '--is-ancestor', sha, 'HEAD')
  } catch {
    return { unavailable: 'Missing or unrelated baseline ref: ' + (ref ?? 'origin/master') }
  }
  const tree = git(root, 'rev-parse', sha + '^{tree}').trim()
  const file = join(root, 'verification/baselines', tree + '.json')
  if (!existsSync(file)) return { unavailable: 'No baseline for ' + sha }
  const data = JSON.parse(readFileSync(file, 'utf8'))
  if (data.schema !== 1 || data.tree !== tree) throw new Error('Invalid baseline for ' + sha)
  const { node, platform, arch } = data.environment
  const vitest = JSON.parse(readFileSync(join(root, 'node_modules/vitest/package.json'), 'utf8'))
  if (data.environment.vitest !== vitest.version) return { unavailable: 'Vitest version changed' }
  if (node !== process.versions.node || platform !== process.platform || arch !== process.arch) {
    return { unavailable: 'Baseline requires ' + [platform, arch, node].join('/') }
  }
  return { ...data, commit: sha }
}

/**
 * Keep rewriting Web suites separate and preserve all sliced projects. Bound command lengths on Windows.
 * @param lane - Vitest lane name.
 * @param files - Selected relative files.
 * @returns Vitest arguments and expected paths per invocation.
 */
export function batches(lane, files) {
  const batches = []
  let pool = files
  let args = []
  if (lane === 'web') {
    for (const file of WEB_SNAPSHOT_SERIAL_FILES) {
      if (files.includes(file)) batches.push({ files: [file], args: ['--project=' + WEB_SNAPSHOT_SERIAL_PROJECT] })
    }
    pool = files.filter(file => !WEB_SNAPSHOT_SERIAL_FILES.includes(file))
    args = [...WEB_SNAPSHOT_POOL_PROJECTS.map(project => '--project=' + project), '--fileParallelism']
  }
  let size = Infinity
  const limit = process.platform === 'win32' ? 20000 : 512000
  for (const file of pool) {
    if (size + file.length > limit) {
      batches.push({ args, files: [] })
      size = 0
    }
    batches.at(-1).files.push(file)
    size += file.length + 3
  }
  return batches
}

/**
 * Match occurrences by lane, file and full test name. An extra duplicate remains unmatched.
 * @param report - Reporter output.
 * @param prior - One historical lane, if compatible.
 * @returns Separate lists of historical and unmatched failures.
 */
export function compareFailures(report, prior) {
  const matched = []
  const unmatched = []
  for (const kind of ['failures', 'suiteFailures']) {
    const remaining = [...(prior?.[kind] ?? [])]
    for (const failure of report[kind]) {
      const index = remaining.findIndex(item => item.file === failure.file && item.name === failure.name)
      if (index >= 0) remaining.splice(index, 1)
      const list = index >= 0 ? matched : unmatched
      list.push({ ...failure, kind })
    }
  }
  return { matched, unmatched }
}
