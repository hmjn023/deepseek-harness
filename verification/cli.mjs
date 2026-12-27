import { existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { execaSync } from 'execa'
import { affected, init, load, names, readJson, workspace } from './targets.mjs'
import { compare, filesDigest, invalidTransform, markdown, sample, score, snapshot } from './report.mjs'

const [command, name, ...args] = process.argv.slice(2)
const output = target => '.mutator/verification/' + target.name
const run = (program, argv, env) => execaSync(program, argv, { preferLocal: true, stdio: 'inherit', env })
const config = ['--config', 'verification/vitest.config.ts']

function changed(ref = 'HEAD') {
  const git = (...argv) => execaSync('git', argv).stdout.split('\0').filter(Boolean)
  const commit = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}')[0]
  const files = [...git('diff', '--name-only', '-z', commit, '--'), ...git('ls-files', '--others', '--exclude-standard', '-z')]
  const graph = workspace()
  return names().filter(id => affected(load(id), files, graph))
}

function mutation(target, env, extra) {
  run('mutator', [...config, ...target.sources.flatMap(file => ['--include', file]),
    '--no-typecheck', '-j', '2', '--max-workers', '2', '--reporter', 'text', '--reporter', 'json', ...extra], env)
}

function measure(target, env) {
  const dir = output(target)
  const file = dir + '/result.json'
  const baseline = command === 'baseline'
  const baselineOptions = {
    replace: { type: 'boolean' }, sample: { type: 'string' }, full: { type: 'boolean' },
  }
  const options = { from: { type: 'string' }, ...(baseline ? baselineOptions : {}) }
  const { values } = parseArgs({ args, options })
  if (values.from && (name === 'all' || values.sample)) throw new Error('Import one target using its configured scope')
  if (values.sample !== undefined && !/^[1-9][0-9]*$/.test(values.sample)) throw new Error('Expected --sample <positive integer>')
  if (values.full && values.sample !== undefined) throw new Error('Choose --full or --sample')
  if (baseline && existsSync(file) && !values.replace) throw new Error('Baseline exists. Use --replace to start over.')
  if (!baseline && !existsSync(file)) throw new Error('Run verify:baseline ' + target.name + ' first')
  const prior = baseline ? undefined : readJson(file)
  if (prior && (!isDeepStrictEqual(filesDigest(target.sources), prior.before.sources) || target.seed !== prior.before.seed)) {
    throw new Error('Sources or seed changed. Start a new baseline.')
  }
  if (prior && invalidTransform(prior.before)) throw new Error('Decorator instrumentation changed. Refresh baseline.')
  mkdirSync(dir, { recursive: true })
  const work = mkdtempSync(dir + '/run-')
  function collect(stage, ids = []) {
    const path = work + '/' + stage
    run(process.execPath, ['verification/measure.mjs', target.name, path, stage, ...ids], env)
    return readJson(path + '/summary.json')
  }
  let selection = prior?.selection
  if (baseline && values.sample !== undefined) {
    selection = sample(collect('plan'), Number(values.sample))
  } else if (baseline && !values.full && target.sample) {
    selection = readJson('verification/targets/' + target.sample)
  }
  const raw = values.from ? readJson(values.from) : collect('measurement', selection)
  const result = snapshot(target, raw, selection, Boolean(values.from))
  if (prior && invalidTransform(result)) throw new Error('Cannot verify decorator order in an imported result.')
  const before = prior?.before ?? result
  const after = prior && result
  const delta = after && compare(before, after)
  writeFileSync(work + '/result.json', JSON.stringify({ before, selection, after, delta }, null, 2))
  renameSync(work + '/result.json', file)
  writeFileSync(dir + '/report.md', markdown(before, after, delta))
  if (delta?.lost) process.exitCode = 1
}

function summary(target) {
  const dir = output(target)
  if (!existsSync(dir + '/result.json')) return [target.name, 'unmeasured', '—', '—', '—', '—']
  const { before, after, delta } = readJson(dir + '/result.json')
  const latest = after ?? before
  const stale = invalidTransform(latest) || !isDeepStrictEqual(filesDigest(target.sources), before.sources)
    || (!latest.imported && !isDeepStrictEqual(filesDigest(target.tests), latest.tests)) || target.seed !== before.seed
  let label = latest.imported ? 'imported' : 'details'
  if (stale) label = 'inputs changed'
  return [target.name, score(before), after ? score(after) : '—', delta?.gained ?? '—', delta?.lost ?? '—',
    '[' + label + '](' + target.name + '/report.md)']
}

function overview(ids) {
  const lines = ['| Target | Baseline | Current | Gained | Lost | Report |', '|---|---|---|---:|---:|---|',
    ...ids.map(id => '| ' + summary(load(id)).join(' | ') + ' |')]
  console.log(lines.join('\n'))
  if (!name || name === 'all') {
    mkdirSync('.mutator/verification', { recursive: true })
    writeFileSync('.mutator/verification/index.md', lines.join('\n') + '\n')
  }
}

function execute(target, action) {
  const env = { DSH_VERIFY_TESTS: JSON.stringify(target.tests), ORACLE_SEED: target.seed }
  const { name: id, tests, sources, oracles, models } = target
  if (action === 'list') {
    console.log(id, { sources: sources.length, tests: tests.length, oracles: oracles.length, models: models.length })
  } else if (action === 'mutate') {
    mutation(target, env, args)
  } else if (action === 'baseline' || action === 'compare') {
    measure(target, env)
    console.log(summary(target).join(' | '))
  } else {
    if ((!name || name === 'all') && ((action === 'oracle' && !oracles.length) || (action === 'model' && !models.length))) {
      console.log('Skipping', id, 'without', action)
      return
    }
    if (action === 'oracle') {
      if (!oracles.length) throw new Error('No *.oracle.spec.ts(x) in ' + id)
      run('vitest', ['run', ...config], { ...env, DSH_VERIFY_TESTS: JSON.stringify(oracles) })
    }
    if (action === 'verify' || action === 'test') run('vitest', ['run', ...config], env)
    if (action === 'verify' || action === 'model') {
      if (action === 'model' && !models.length) throw new Error('No TLA model in ' + id)
      for (const model of models) run('tla', [model], env)
    }
  }
}

function main() {
  if (command === 'batch') return import('./batch.mjs').then(module => module.batch(process.argv.slice(3)))
  if (command === 'rank' && !name) return import('./rank.mjs').then(module => module.rank())
  if (command === 'changed') {
    const { values, positionals } = parseArgs({
      args: process.argv.slice(3), allowPositionals: true, options: { list: { type: 'boolean' } },
    })
    if (positionals.length > 1) throw new Error('Expected a single Git ref')
    const ids = changed(positionals[0])
    console.log('Affected targets', ids.join(', ') || '(none)')
    if (!values.list) for (const id of ids) execute(load(id), 'verify')
    return
  }
  if (command === 'init' && name && args.length <= 1) return init(name, args[0])
  if (!['verify', 'test', 'oracle', 'model', 'list', 'mutate', 'baseline', 'compare', 'report'].includes(command)) {
    throw new Error('Use verify:list, verify:init <package> [name], or verify <target>')
  }
  if (args.length && !['baseline', 'compare', 'mutate'].includes(command)) throw new Error('Unexpected arguments')
  if (!name && ['mutate', 'baseline', 'compare'].includes(command)) throw new Error('Specify a target or all')
  const ids = !name || name === 'all' ? names() : [name]
  if (command === 'report') return overview(ids)
  if (!ids.length) console.log('No matching targets')
  for (const id of ids) execute(load(id), command)
}

try {
  await main()
} catch (error) {
  console.error(error.shortMessage ?? error.message)
  process.exitCode = 1
}
