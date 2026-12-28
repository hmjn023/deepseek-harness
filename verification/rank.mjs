import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { posix, relative, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { execaSync } from 'execa'
import ts from 'typescript'
import { load, names, readJson } from './targets.mjs'
import { filesDigest, invalidTransform, score } from './report.mjs'

const output = '.mutator/verification'
const K = ts.SyntaxKind
const decisions = new Set([K.IfStatement, K.ConditionalExpression, K.CaseClause, K.CatchClause,
  K.ForStatement, K.ForInStatement, K.ForOfStatement, K.WhileStatement, K.DoStatement])
const logical = new Set([K.AmpersandAmpersandToken, K.BarBarToken, K.QuestionQuestionToken])

export function metrics(file, text) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest)
  let branches = 0
  let tests = 0
  function visit(node) {
    if (decisions.has(node.kind) || (ts.isBinaryExpression(node) && logical.has(node.operatorToken.kind))) branches++
    if (ts.isCallExpression(node)) {
      let fn = node.expression
      while (ts.isPropertyAccessExpression(fn)) fn = fn.expression
      if (ts.isIdentifier(fn) && ['it', 'test'].includes(fn.text)) tests++
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return { branches, tests }
}

function order(rows, field, rank, nonVendorRank) {
  rows.sort((a, b) => (b[field] ?? -1) - (a[field] ?? -1) || a.root.localeCompare(b.root, 'en'))
  let nonVendor = 0
  for (const [i, row] of rows.entries()) {
    if (row[field] === null) continue
    row[rank] = i + 1
    if (!row.root.startsWith('vendor/')) row[nonVendorRank] = ++nonVendor
  }
}

export function prioritize(rows) {
  const scale = key => Math.log1p(Math.max(1, ...rows.map(row => row[key])))
  const complexity = scale('branches')
  const impact = scale('dependents')
  for (const row of rows) {
    const { branches, dependents, tests } = row
    const gap = branches / (branches + 5 * tests || 1)
    row.staticPriority = row.files ? +(50 * Math.log1p(branches) / complexity
      + 30 * Math.log1p(dependents) / impact + 20 * gap).toFixed(2) : null
    row.bonus = 0
    if (row.mutation) {
      const { missed, total } = row.mutation
      row.bonus = +(10 * missed / Math.max(20, total)).toFixed(2)
    }
    row.priority = row.files ? +(row.staticPriority + row.bonus).toFixed(2) : null
  }
  order(rows, 'staticPriority', 'staticRank', 'staticNonVendorRank')
  order(rows, 'priority', 'rank', 'nonVendorRank')
  return rows
}

export function inventory(packages) {
  const rows = new Map()
  for (const { name, path } of packages) {
    const root = relative(process.cwd(), path).split(sep).join('/') || '.'
    rows.set(root, { root, name, dependents: 0, files: 0, branches: 0, tests: 0, targets: [], hotspot: null })
  }
  const byName = new Map([...rows.values()].map(row => [row.name, row]))
  for (const row of rows.values()) {
    const pkg = readJson(row.root + '/package.json')
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies })) {
      const provider = byName.get(dep)
      if (provider && provider !== row) provider.dependents++
    }
  }
  return rows
}

function owner(rows, file) {
  let dir = posix.dirname(file)
  while (dir !== '.' && !rows.has(dir)) dir = posix.dirname(dir)
  return rows.get(dir)
}

export function wholePackage(root, config) {
  return isDeepStrictEqual(config.sources, [root + '/src/**/*.{ts,tsx}'])
    && isDeepStrictEqual(config.tests, [root + '/tests/**/*.spec.{ts,tsx}'])
}

export function packageMeasurement(root, config, current) {
  if (current.imported !== false || !wholePackage(root, config)) return
  const counts = { Killed: 0, Timeout: 0, RuntimeError: 0, Survived: 0, NoCoverage: 0, Ignored: 0, CompileError: 0 }
  for (const { status } of current.rows) {
    if (!Object.hasOwn(counts, status)) return
    counts[status]++
  }
  const detected = counts.Killed + counts.Timeout + counts.RuntimeError
  const missed = counts.Survived + counts.NoCoverage
  const total = detected + missed
  if (!total) return
  return { target: current.target, detected, missed, total, counts, score: score(current) }
}

export function staleResult(target, current, version) {
  return invalidTransform(current) || current.target !== target.name || current.version !== version || current.seed !== target.seed
    || !isDeepStrictEqual(filesDigest(target.sources), current.sources)
    || (!current.imported && !isDeepStrictEqual(filesDigest(target.tests), current.tests))
}

function annotate(rows) {
  const version = readJson('package.json').devDependencies['@mizchi/mutator']
  const selected = new Set()
  for (const name of names()) {
    const target = load(name)
    const path = output + '/' + name + '/result.json'
    const result = existsSync(path) && readJson(path)
    const current = result.after ?? result.before
    const stale = current && staleResult(target, current, version)
    const config = readJson('verification/targets/' + name + '.json')
    for (const file of target.sources) selected.add(file)
    for (const row of new Set(target.sources.map(file => owner(rows, file)))) {
      const subset = current ? current.rows.filter(item => owner(rows, item.file) === row) : []
      let label = current ? score({ rows: subset }) : 'unmeasured'
      if (stale) label = 'stale'
      if (current && !stale) {
        const measurement = packageMeasurement(row.root, config, current)
        // Multiple aliases can measure overlapping mutant sets. Use one run.
        if (measurement && measurement.total > (row.mutation?.total ?? 0)) row.mutation = measurement
      }
      row.targets.push(name + ' ' + label + (current?.imported ? ' imported' : ''))
    }
  }
  return selected
}

function measuredTable(ranked) {
  const measured = ranked.filter(row => row.nonVendorRank && row.mutation)
  if (!measured.length) return []
  return ['## Measured packages (ranks exclude vendor)', '',
    '| Static rank | Rank | Package | Static score | Bonus | Score | Detected | Killed | Timeout | RuntimeError | Survived | NoCoverage | Ignored | CompileError |',
    '|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...measured.map(row => {
      const { target, score, counts } = row.mutation
      const link = '[' + row.root + '](' + target + '/report.md)'
      return '| ' + [row.staticNonVendorRank, row.nonVendorRank, link, row.staticPriority, row.bonus,
        row.priority, score, counts.Killed, counts.Timeout, counts.RuntimeError,
        counts.Survived, counts.NoCoverage, counts.Ignored, counts.CompileError].join(' | ') + ' |'
    }), '']
}

export function rank({ quiet = false } = {}) {
  const packages = JSON.parse(execaSync('pnpm', ['-r', 'list', '--depth', '-1', '--json']).stdout)
  const rows = inventory(packages)
  const selected = annotate(rows)
  const files = execaSync('git', ['ls-files', '-co', '--exclude-standard', '-z']).stdout.split('\0')
  const sources = new Set()
  const specs = new Set()
  for (const file of [...new Set(files)].sort()) {
    if (!/\.[cm]?[jt]sx?$/.test(file) || /\.d\.[cm]?ts$/.test(file) || !existsSync(file)) continue
    const row = owner(rows, file)
    const local = posix.relative(row.root, file)
    const test = /\.(spec|test)\.[cm]?[jt]sx?$/.test(local)
    if (!test && (!local.startsWith('src/') || /\b(__tests__|tests)\//.test(local))) continue
    const { tests, branches } = metrics(file, readFileSync(file, 'utf8'))
    if (test) {
      if (/^tests\/.*\.spec\.tsx?$/.test(local)) specs.add(row.root)
      row.tests += tests
      continue
    }
    if (/\.tsx?$/.test(file)) sources.add(row.root)
    row.files++
    row.branches += branches
    if (!selected.has(file) && branches > (row.hotspot?.branches ?? 0)) row.hotspot = { file, branches }
  }
  const ranked = prioritize([...rows.values()])
  const used = new Set(names())
  for (const row of ranked) {
    const id = posix.basename(row.root)
    if (/^(packages|apps)\//.test(row.root) && sources.has(row.root) && specs.has(row.root)
      && !row.targets.length && /^[a-z0-9][a-z0-9_-]*$/.test(id)) {
      let alias = id
      if (used.has(id) || id === 'all') alias = row.root.split('/').slice(-2).join('-')
      if (used.has(alias) || !/^[a-z0-9][a-z0-9_-]*$/.test(alias)) continue
      used.add(alias)
      row.initName = alias
      row.init = 'pnpm run verify:init ' + row.root + (alias === id ? '' : ' ' + alias)
    }
  }
  const ready = ranked.flatMap((row, i) => row.init ? ['- #' + (i + 1) + ' `' + row.init + '`'] : [])
  const lines = ['# Verification priorities', '',
    ranked.length + ' workspace entries including root. ' + ranked.filter(row => row.files).length + ' scored.',
    'Static score = 50 × log-normalized branches + 30 × log-normalized direct runtime consumers + 20 × branches / (branches + 5 × test calls).',
    'Counts use JS/TS under src and local spec/test declarations. No eligible source means unranked. Test calls approximate test volume, not coverage.',
    'Score adds 10 × (Survived + NoCoverage) / max(20, scored mutants) for fresh local verify:init suites. Small samples have less influence.',
    'Detected includes Killed, Timeout and RuntimeError. Ignored and CompileError are excluded. Samples only describe selected mutants.',
    'Unmeasured, imported, partial and stale results add zero. For overlapping aliases, the largest eligible run wins.',
    'Next file has the most branches outside registered targets. Paths are package-relative.', '',
    ...measuredTable(ranked),
    '## Top unregistered packages matching verify:init conventions (' + ready.length + ' eligible)', '',
    ...ready.slice(0, 10), '', '## All packages', '',
    '| Rank | Static rank | Score | Static score | Package | Branches | Consumers | Tests | Selected mutations | Next file |',
    '|---:|---:|---:|---:|---|---:|---:|---:|---|---|',
    ...ranked.map(r => '| ' + [r.rank ?? '—', r.staticRank ?? '—', r.priority ?? '—', r.staticPriority ?? '—', r.root, r.branches,
      r.dependents, r.tests, r.targets.join(', ') || '—', r.hotspot ? posix.relative(r.root, r.hotspot.file) : '—'].join(' | ') + ' |')]
  mkdirSync(output, { recursive: true })
  writeFileSync(output + '/ranking.md', lines.join('\n') + '\n')
  writeFileSync(output + '/ranking.json', JSON.stringify(ranked, null, 2) + '\n')
  if (!quiet) console.log(lines.slice(0, lines.indexOf('## All packages') + 14).join('\n'), '\nFull ranking in', output + '/ranking.{md,json}')
  return ranked
}
