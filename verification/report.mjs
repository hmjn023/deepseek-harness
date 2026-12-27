import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'

const hash = data => createHash('sha256').update(data).digest('hex')
const ids = z.array(z.string().min(1)).min(1).refine(list => new Set(list).size === list.length)
const point = z.object({ line: z.number().int().positive(), column: z.number().int().positive() })
const mutant = z.object({
  id: z.string(), location: z.object({ start: point, end: point }), replacement: z.string(),
  mutatorName: z.string(), status: z.enum(['Killed', 'Survived', 'NoCoverage', 'Ignored', 'Timeout', 'RuntimeError', 'CompileError']),
  statusReason: z.string().optional(), killedBy: z.array(z.string()).optional(),
})

// Older Vitest runs instrumented emitted decorator helpers. The planner
// still keyed mutants by raw TS, so those verdicts cannot establish coverage.
export function hasDecorators(files) {
  return files.some(file => /^\s*@[A-Za-z_$][\w$]*/m.test(readFileSync(file, 'utf8')))
}

export function invalidTransform(result) {
  return !result.beforeDecorators && hasDecorators([...new Set((result.rows ?? []).map(row => row.file))])
}

export function filesDigest(files) {
  return Object.fromEntries(files.map(file => [file, hash(readFileSync(file))]))
}

// A planner report may contain pending entries. Only the final selection must be complete.
export function sample(report, size) {
  const candidates = Object.values(report.files).flatMap(file => file.mutants)
    .filter(m => m.status !== 'Ignored').map(m => m.id)
  if (!Number.isSafeInteger(size) || size < 1 || size > candidates.length) {
    throw new Error('Sample must be between 1 and ' + candidates.length)
  }
  return ids.parse(candidates.sort().slice(0, size))
}

export function snapshot(target, report, selected, imported = false) {
  if (report.framework?.name !== 'mutator' || !report.framework.version) throw new Error('Expected mutator JSON')
  const wanted = selected && new Set(ids.parse(selected))
  const sources = filesDigest(target.sources)
  if (imported && !isDeepStrictEqual(Object.keys(report.files).sort(), Object.keys(sources).sort())) {
    throw new Error('Mutation report does not match the source set')
  }
  // mutator omits files with no candidates, including type-only entry points.
  const warnings = [...report.warnings ?? []]
  for (const file of target.sources) {
    if (!Object.hasOwn(report.files, file)) warnings.push({ file, message: 'No mutation candidates in report' })
  }
  const rows = []
  for (const [file, entry] of Object.entries(report.files)) {
    if (sources[file] !== hash(entry.source)) throw new Error('Unexpected or changed source ' + file)
    for (const raw of entry.mutants) {
      if (wanted && !wanted.has(raw.id)) continue
      if (raw.status === 'Pending') throw new Error('Unfinished mutant ' + raw.id)
      const { killedBy, ...row } = mutant.parse(raw)
      rows.push({ file, ...row, test: killedBy?.[0] })
    }
  }
  rows.sort((a, b) => a.id.localeCompare(b.id))
  ids.parse(rows.map(row => row.id))
  if (wanted && rows.length !== wanted.size) throw new Error('Missing selected mutants')
  return {
    beforeDecorators: !imported, target: target.name, seed: target.seed, version: report.framework.version, sources,
    tests: imported ? Object.keys(report.testFiles) : filesDigest(target.tests), rows, warnings, imported,
  }
}

const detected = status => ['Killed', 'Timeout', 'RuntimeError'].includes(status)
const missed = status => ['Survived', 'NoCoverage'].includes(status)
const identity = ({ file, id, location, replacement, mutatorName }) => ({ file, id, location, replacement, mutatorName })

export function compare(before, after) {
  for (const field of ['target', 'seed', 'version', 'sources']) {
    if (!isDeepStrictEqual(before[field], after[field])) throw new Error('Incompatible ' + field + '. Refresh baseline.')
  }
  if (!isDeepStrictEqual(before.rows.map(identity), after.rows.map(identity))) throw new Error('Mutant set changed')
  const changes = after.rows.flatMap((row, i) => {
    const previous = before.rows[i].status
    if (previous === row.status) return []
    if ((detected(previous) || missed(previous)) !== (detected(row.status) || missed(row.status))) {
      throw new Error('Scoring eligibility changed for ' + row.id)
    }
    return [{ ...row, previous }]
  })
  return {
    gained: changes.filter(row => missed(row.previous) && detected(row.status)).length,
    lost: changes.filter(row => detected(row.previous) && missed(row.status)).length,
    changes,
  }
}

export function score({ rows }) {
  const hits = rows.filter(row => detected(row.status)).length
  const total = hits + rows.filter(row => missed(row.status)).length
  return total ? hits + '/' + total + ' (' + (100 * hits / total).toFixed(1) + '%)' : 'n/a'
}

export function markdown(before, after, delta) {
  const current = after ?? before
  const lines = [
    '# ' + current.target, '', 'Baseline ' + score(before),
    ...(after ? ['','Current ' + score(after) + ' · gained ' + delta.gained + ' · lost ' + delta.lost] : []),
    ...(current.imported || before.imported ? ['', 'Imported historical results. Original test hashes and seeds are not recorded.'] : []),
    '', 'Configured seed ' + current.seed + ' · mutator ' + current.version + ' · ' + current.rows.length + ' selected',
    '', 'Counts include timeouts and runtime errors as detected. Review these separately.',
    '', '## Changes and remaining findings', '',
    '| File | ID | Previous | Current | Detail |', '|---|---|---|---|---|',
  ]
  const previous = new Map(before.rows.map(row => [row.id, row.status]))
  for (const row of current.rows) {
    if (row.status === 'Killed' && previous.get(row.id) === 'Killed') continue
    const detail = [row.mutatorName, row.replacement.slice(0, 80), row.statusReason ?? row.test].filter(Boolean).join(' · ')
    lines.push('| ' + [row.file + ':' + row.location.start.line, row.id, previous.get(row.id), row.status, detail]
      .map(value => value.replaceAll('|', '&#124;').replaceAll('\n', ' ')).join(' | ') + ' |')
  }
  if (current.warnings.length) lines.push('', '## Warnings', '', JSON.stringify(current.warnings))
  return lines.join('\n') + '\n'
}
