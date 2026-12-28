import { existsSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { execaSync } from 'execa'
import { init, names, readJson } from './targets.mjs'
import { rank, wholePackage } from './rank.mjs'

export function options(args) {
  const { values } = parseArgs({ args, options: {
    top: { type: 'string', default: '10' }, sample: { type: 'string', default: '50' },
    list: { type: 'boolean' }, replace: { type: 'boolean' }, next: { type: 'boolean' },
  } })
  for (const key of ['top', 'sample']) {
    if (!/^[1-9]\d*$/.test(values[key]) || !Number.isSafeInteger(Number(values[key]))) {
      throw new Error('Expected --' + key + ' <positive integer>')
    }
    values[key] = Number(values[key])
  }
  return values
}

export function plan(rows, configs, { top, next }) {
  return rows.filter(row => row.nonVendorRank && !(next && row.mutation)).slice(0, top).map(row => {
    const existing = row.mutation?.target ?? configs.find(c => wholePackage(row.root, c.config))?.name
    return { root: row.root, rank: row.nonVendorRank, name: existing ?? row.initName,
      register: !existing && !!row.initName, fresh: !!row.mutation }
  })
}

export function action(job, previous, { sample, replace }) {
  if (!job.name) return 'unsupported'
  if (!previous || replace) return 'measure'
  if (job.fresh && previous.selection?.length === sample) return 'reuse'
  return 'blocked'
}

export function batch(args) {
  const params = options(args)
  const configs = names().map(name => ({ name, config: readJson('verification/targets/' + name + '.json') }))
  const jobs = plan(rank({ quiet: true }), configs, params)
  const dir = '.mutator/verification/'
  const save = () => writeFileSync(dir + 'batch.json', JSON.stringify({ params, jobs }, null, 2) + '\n')
  for (const job of jobs) {
    const file = dir + job.name + '/result.json'
    job.action = action(job, job.name && existsSync(file) && readJson(file), params)
    console.log(job.rank, job.root, job.action, job.name ?? '')
  }
  if (params.list) return
  save()
  for (const job of jobs) {
    try {
      if (job.action === 'unsupported') throw new Error('No standard package suite or initializer')
      if (job.action === 'blocked') throw new Error('Incompatible existing baseline. Review before using --replace.')
      if (job.action === 'measure') {
        if (job.register) init(job.root, job.name)
        execaSync(process.execPath, ['verification/cli.mjs', 'baseline', job.name, '--sample', String(params.sample),
          ...(params.replace ? ['--replace'] : [])], { stdio: 'inherit' })
      }
      job.status = 'ok'
    } catch (error) {
      job.status = 'failed'
      job.error = error.shortMessage ?? error.message
      console.error(job.root, job.error)
      process.exitCode = 1
    }
    save()
  }
  const ranked = rank()
  for (const job of jobs) {
    const row = ranked.find(r => r.root === job.root)
    job.finalRank = row?.nonVendorRank
    if (job.status === 'ok') {
      job.measurement = row?.mutation
      if (!job.measurement || job.measurement.target !== job.name) {
        job.status = 'failed'
        job.error = 'No eligible result in final ranking'
        console.error(job.root, job.error)
        process.exitCode = 1
      }
    }
  }
  save()
}
