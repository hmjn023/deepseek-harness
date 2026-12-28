/** Select local test files and compare failures with a pinned historical run. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, posix, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { unitImpact, workflow } from './unit-impact.mjs'
import { webImpact } from './web-impact.mjs'
import { execaSync } from 'execa'
import { baseline, batches, changes, compareFailures, productInputs } from './diff-plan.mjs'

const startedAt = performance.now()
const root = process.cwd()
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    list: { type: 'boolean' }, built: { type: 'boolean' }, baseline: { type: 'string' },
    lane: { type: 'string', multiple: true }, path: { type: 'string', multiple: true },
    workers: { type: 'string' }, help: { type: 'boolean' },
  },
})
if (values.help) {
  console.log(`pnpm run verify:diff [ref] [--list] [--lane unit|web|self|expected|snapshot|e2e]
  Default: unit + Web + workflow self-tests affected since HEAD, including untracked files.
  --path <repo-relative path>  Substitute an explicit change set (repeatable).
  --lane <name>               Restrict lanes (repeatable). Additional integration lanes run in full.
  --workers N                 Vitest worker limit (Web defaults to 1).
  --built                     Use existing artifacts and native addon.
  --baseline <ref>            Compare against this exact ancestor (default origin/master).
  --list                      Print the plan as JSON without building or testing.`)
  process.exit(0)
}
const lanes = new Set(values.lane ?? ['self', 'unit', 'web'])
const valid = ['self', 'unit', 'web', 'expected', 'snapshot', 'e2e']
if (positionals.length > 1 || (values.path && positionals.length)) throw new Error('Choose one ref or --path inputs')
function workerCount(lane) {
  const workers = values.workers ?? (lane === 'web' ? process.env.DSH_WEB_SNAPSHOT_WORKERS ?? '1' : undefined)
  if (workers !== undefined && (!/^[1-9]\d*$/.test(workers) || !Number.isSafeInteger(Number(workers)))) {
    throw new Error('Expected a positive worker count')
  }
  return workers
}
for (const lane of lanes) {
  if (!valid.includes(lane)) throw new Error('Unknown lane: ' + lane)
  workerCount(lane)
}

function inputPath(file) {
  const path = posix.normalize(file.replaceAll('\\', '/'))
  if (!file || path.startsWith('/') || /^(?:\.\.(?:\/|$)|[A-Za-z]:)/.test(path)) throw new Error('Expected a repository path')
  return path
}

const change = values.path
  ? { files: [...new Set(values.path.map(inputPath))] }
  : changes(root, positionals[0] ?? 'HEAD')
// GitHub discovers workflows directly under this directory. Keep other CI inputs in the product graph.
const workflows = change.files.filter(file => workflow.test(file))
const candidates = change.files.filter(file => !workflow.test(file) && file !== '.github/AGENTS.md')
const inputs = change.sha ? productInputs(root, change.sha, candidates) : candidates
const prior = baseline(root, values.baseline)
const plan = {
  change, baseline: prior.commit ?? null, unavailable: prior.unavailable, lanes: {},
}
if (lanes.has('self')) {
  plan.self = workflows.length > 0 || change.files.some(path => path.startsWith('verification/') || path === 'package.json')
}
if (lanes.has('unit')) plan.lanes.unit = await unitImpact(root, [...inputs, ...workflows])
if (lanes.has('web')) plan.lanes.web = await webImpact(root, inputs)
for (const lane of ['expected', 'snapshot', 'e2e']) {
  if (lanes.has(lane)) plan.lanes[lane] = { full: true, reasons: ['Explicit full lane'] }
}
if (values.list) console.log(JSON.stringify(plan, null, 2))
else execute()

function invoke(command, args, env = {}) {
  const result = execaSync(command, args, {
    preferLocal: true, stdio: 'inherit', reject: false, env: { DSH_SNAPSHOT: 'replay', ...env },
  })
  if (result.failed) process.exitCode = 1
  if (result.signal || result.exitCode === undefined) throw result
  return result.exitCode
}

function execute() {
  const directory = resolve('.mutator/verification/diff')
  mkdirSync(directory, { recursive: true })
  const run = mkdtempSync(join(directory, 'run-'))
  const summary = { plan, results: [], reuseBuild: values.built ?? false, completed: false }
  const output = join(run, 'summary.json')
  const save = () => writeFileSync(output, JSON.stringify(summary, null, 2) + '\n')
  save()
  console.log('Report', relative(root, output))
  console.log('Baseline', prior.commit ?? prior.unavailable)
  for (const [lane, spec] of Object.entries(plan.lanes)) {
    console.log(lane, spec.full ? 'full' : spec.files.length + '/' + spec.total, spec.reasons.slice(0, 3).join(', '))
  }

  if (plan.self) {
    summary.selfExit = invoke('pnpm', ['run', 'verify:self'])
    save()
  }
  const needsBuild = Object.entries(plan.lanes).some(([lane, spec]) => spec.full || (lane === 'web' && spec.files.length))
  if (!values.built && (needsBuild || plan.lanes.unit?.files.length)) {
    const command = needsBuild ? ['build:artifacts', '--profile', 'local'] : ['build:native-system']
    summary.buildExit = invoke('pnpm', ['run', ...command])
    save()
    if (summary.buildExit !== 0) throw new Error('Prerequisite build failed')
  }

  for (const [lane, spec] of Object.entries(plan.lanes)) {
    const groups = spec.full ? [{ files: [], args: [] }] : batches(lane, spec.files)
    const config = lane === 'unit' ? [] : ['--config', 'vitest.' + lane + '.config.ts']
    const workers = workerCount(lane)
    for (const group of groups) {
      const batchStart = performance.now()
      const path = join(run, lane + '-' + summary.results.length + '.json')
      const exit = invoke('vitest', [
        'run', ...config, ...group.args, ...(workers ? ['--maxWorkers=' + workers] : []),
        '--reporter=default', '--reporter=./verification/diff-reporter.mjs', ...group.files,
      ], { DSH_DIFF_REPORT: path })
      const report = JSON.parse(readFileSync(path, 'utf8'))
      const seen = new Set(report.files)
      const missing = group.files.filter(file => !seen.has(file))
      const { matched, unmatched } = compareFailures(report, prior.lanes?.[lane])
      const { passed, skipped, reason, errors } = report
      const elapsedMs = Math.round(performance.now() - batchStart)
      summary.results.push({ lane, elapsedMs, exit, reason, errors, passed, skipped, missing, matched, unmatched })
      save()
      console.log(lane, { passed, skipped, historical: matched.length, unmatched: unmatched.length, errors, missing: missing.length })
      for (const failure of unmatched) console.error('Unmatched', failure.file, failure.name)
      if (missing.length) console.error('Not collected:', missing)
      if (missing.length || errors || reason !== 'passed' || matched.length || unmatched.length) process.exitCode = 1
      if (reason === 'interrupted') throw new Error('Verification interrupted')
      if (group.args.includes('--project=web-serial') && exit !== 0) throw new Error('Serial Web prerequisite failed')
    }
  }
  summary.elapsedMs = Math.round(performance.now() - startedAt)
  summary.completed = true
  save()
}
