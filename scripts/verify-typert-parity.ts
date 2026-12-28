/**
 * Compare source-only Typert analysis and all emitted text, including Remote maps.
 * node --import tsx/esm scripts/verify-typert-parity.ts [--mode both|ts6|ts6-stable|tsgo|tsrs|compare]
 *   [--base ts6|ts6-stable|tsgo|tsrs] [--against ts6|ts6-stable|tsgo|tsrs] [--out <directory>] [--package <name>]...
 * Run the selected backends separately with the same --out, then use --mode compare to
 * reuse their snapshots. Default to tsgo vs tsrs. Use --base ts6-stable for the legacy comparison.
 * Package filters limit emission while preserving full-workspace declaration merges.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { TypertBackend as Backend } from './typert-analysis.ts'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

function display(value: Json | undefined): string {
  if (value === undefined) return '<missing>'
  const text = JSON.stringify(value)
  return text.length > 140 ? text.slice(0, 140) + '…' : text
}

function firstDifference(
  labels: readonly [Backend, Backend],
  left: Json | undefined,
  right: Json | undefined,
  path: string,
): string | undefined {
  if (left === right) return
  if (typeof left === 'string' && typeof right === 'string') {
    let at = 0
    while (left[at] === right[at]) at++
    const prefix = left.slice(0, at)
    const line = prefix.split('\n').length
    const column = at - prefix.lastIndexOf('\n')
    const excerpt = (value: string) => JSON.stringify(value.slice(Math.max(0, at - 32), at + 64))
    return `${path} (line ${line}, column ${column})\n  ${labels[0]}  ${excerpt(left)}\n  ${labels[1]} ${excerpt(right)}`
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      const diff = firstDifference(labels, left[i], right[i], `${path}[${i}]`)
      if (diff) return diff
    }
    return
  }
  if (left && right && typeof left === 'object' && typeof right === 'object'
    && !Array.isArray(left) && !Array.isArray(right)) {
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const diff = firstDifference(labels, Object.hasOwn(left, key) ? left[key] : undefined,
        Object.hasOwn(right, key) ? right[key] : undefined, `${path}.${key}`)
      if (diff) return diff
    }
    return
  }
  return `${path}\n  ${labels[0]}  ${display(left)}\n  ${labels[1]} ${display(right)}`
}

function readSnapshot(dir: string, backend: Backend) {
  const path = join(dir, `${backend}.json`)
  const snapshot = JSON.parse(readFileSync(path, 'utf8')) as {
    backend: string
    packages: string[]
    model: { faces: Json[] }
    artifacts: Json[]
  }
  if (snapshot.backend !== backend || !Array.isArray(snapshot.packages)
    || !Array.isArray(snapshot.model?.faces) || !snapshot.model.faces.length
    || !Array.isArray(snapshot.artifacts) || !snapshot.artifacts.length) {
    throw new Error(`Invalid or empty Typert snapshot in ${path}`)
  }
  return snapshot
}

function compare(dir: string, base: Backend, backend: Backend): boolean {
  const labels = [base, backend] as const
  const left = readSnapshot(dir, base)
  const right = readSnapshot(dir, backend)
  const scope = firstDifference(labels, left.packages, right.packages, '$.packages')
  if (scope) throw new Error(`Different package selections at ${scope}`)
  const model = firstDifference(labels, left.model, right.model, '$.model')
  let artifacts: string | undefined
  for (let i = 0; i < Math.max(left.artifacts.length, right.artifacts.length); i++) {
    const item = left.artifacts[i] ?? right.artifacts[i]
    const name = item && typeof item === 'object' && 'package' in item ? item.package : undefined
    artifacts = firstDifference(labels, left.artifacts[i], right.artifacts[i], `$.artifacts[${i}]`)
    if (artifacts) {
      if (typeof name === 'string') artifacts = `${name} ${artifacts}`
      break
    }
  }
  if (model) console.error(`Typert model mismatch at ${model}`)
  if (artifacts) console.error(`Typert artifact mismatch at ${artifacts}`)
  if (model || artifacts) return false
  console.log(`Typert parity (${base} vs ${backend}) passed for ${left.model.faces.length} faces and ${left.artifacts.length} artifacts`)
  return true
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      mode: { type: 'string', default: 'both' },
      base: { type: 'string' },
      against: { type: 'string' },
      out: { type: 'string' },
      package: { type: 'string', multiple: true },
    },
  })
  const mode = values.mode
  const base = values.base ?? 'tsgo'
  const against = values.against ?? 'tsrs'
  if (base !== 'ts6' && base !== 'ts6-stable' && base !== 'tsgo' && base !== 'tsrs') throw new Error('Unknown --base engine')
  if (against !== 'ts6' && against !== 'ts6-stable' && against !== 'tsgo' && against !== 'tsrs') throw new Error('Unknown --against engine')
  if (base === against) throw new Error('Choose two different backends')
  if ((values.base || values.against) && mode !== 'both' && mode !== 'compare') throw new Error('Use both or compare mode for comparisons')
  const packages = [...new Set(values.package)].sort()
  if (mode === 'compare') {
    if (!values.out || packages.length) throw new Error('Use --mode compare --out <directory> without --package')
    return compare(resolve(values.out), base, against) ? 0 : 1
  }
  if (mode !== 'both' && mode !== 'ts6' && mode !== 'ts6-stable' && mode !== 'tsgo' && mode !== 'tsrs') throw new Error(`Unknown Typert mode ${mode}`)
  const root = resolve(import.meta.dirname, '..')
  const dir = values.out ? resolve(values.out) : mkdtempSync(join(tmpdir(), 'typert-parity-'))
  if (mode !== 'both') {
    const { analyzeTypert } = await import('./typert-analysis.ts')
    const { typertContributors } = await import('./typert-contributors.ts')
    const owners = typertContributors(root)
    const selected = packages.length ? packages : [...owners].filter(([, owner]) => owner.publishes).map(([name]) => name)
    for (const name of selected) {
      if (!owners.get(name)?.publishes) throw new Error(`Unknown Typert publisher: ${name}`)
    }
    const { model, artifacts } = analyzeTypert(root, mode, selected)
    const generated = new Set(artifacts.map(artifact => artifact.package))
    if (artifacts.length !== selected.length || selected.some(name => !generated.has(name))) {
      throw new Error(`Incomplete ${mode} Typert generation`)
    }
    if (!model.faces.length || !artifacts.length) throw new Error(`Empty ${mode} Typert analysis`)
    const path = join(dir, `${mode}.json`)
    mkdirSync(dir, { recursive: true })
    // Bigint literals are part of the model and must remain distinct from strings.
    writeFileSync(path, JSON.stringify({ backend: mode, packages, model, artifacts },
      (_key, value: unknown) => typeof value === 'bigint' ? { $bigint: String(value) } : value))
    console.log(`${mode} wrote ${artifacts.length} artifacts and the workspace model to ${path}`)
    return 0
  }

  // Each analyzer releases its entire heap before the other one starts.
  for (const backend of [base, against]) {
    const child = spawnSync(process.execPath, [
      '--import', 'tsx/esm', import.meta.filename, '--mode', backend, '--out', dir,
      ...packages.flatMap(name => ['--package', name]),
    ], { cwd: root, stdio: 'inherit' })
    if (child.error) throw child.error
    if (child.status !== 0) throw new Error(`${backend} analysis failed (${child.signal ?? child.status}) in ${dir}`)
  }
  if (!compare(dir, base, against)) return 1
  if (!values.out) rmSync(dir, { recursive: true, force: true })
  return 0
}

if (import.meta.main) {
  try {
    process.exitCode = await main()
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
}
