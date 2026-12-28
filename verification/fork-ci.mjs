/** Send only fixed lane names and counts from the PR plan to GitHub Actions. */
import { appendFileSync, readFileSync } from 'node:fs'
import { z } from 'zod'

const lane = z.object({ files: z.array(z.string()), total: z.number().int().nonnegative() })
const plan = z.object({ self: z.boolean(), lanes: z.object({ unit: lane, web: lane }) })
const { self, lanes } = plan.parse(JSON.parse(readFileSync(process.argv[2], 'utf8')))
const selected = []
const rows = ['## Affected tests', '']
for (const name of ['unit', 'web']) {
  const { files, total } = lanes[name]
  if (files.length > total || !total) throw new Error('Invalid inventory for ' + name)
  if (files.length) selected.push(name)
  rows.push('- ' + name + ' ' + files.length + '/' + total)
}
rows.push('- Verification self-tests ' + (self ? 'selected' : 'skipped'))
appendFileSync(process.env.GITHUB_STEP_SUMMARY, rows.join('\n') + '\n')
appendFileSync(process.env.GITHUB_OUTPUT, 'lanes=' + JSON.stringify(selected) + '\nself=' + self + '\n')
