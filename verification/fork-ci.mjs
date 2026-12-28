/** Send only fixed lane names and counts from the PR plan to GitHub Actions. */
import { appendFileSync, readFileSync } from 'node:fs'
import { z } from 'zod'

const lane = z.object({
  deferred: z.number().int().nonnegative().default(0),
  files: z.array(z.string()),
  total: z.number().int().nonnegative(),
})
const plan = z.object({ self: z.boolean(), policy: z.boolean().default(false), lanes: z.object({ unit: lane, web: lane }) })
const { self, policy, lanes } = plan.parse(JSON.parse(readFileSync(process.argv[2], 'utf8')))
const selected = []
const rows = ['## Affected tests', '']
for (const name of ['unit', 'web']) {
  const { files, total, deferred } = lanes[name]
  if (files.length > total || !total) throw new Error('Invalid inventory for ' + name)
  if (files.length) selected.push(name)
  rows.push('- ' + name + ' ' + files.length + '/' + total + ' (' + deferred + ' deferred to full verification)')
}
if (selected.includes('unit') && !selected.includes('web')) selected.push('typecheck')
rows.push('- Issue policy tests ' + (policy ? 'selected' : 'skipped'))
rows.push('- Verification self-tests ' + (self ? 'selected' : 'skipped'))
appendFileSync(process.env.GITHUB_STEP_SUMMARY, rows.join('\n') + '\n')
appendFileSync(process.env.GITHUB_OUTPUT, 'lanes=' + JSON.stringify(selected) + '\nself=' + (self || policy) + '\n')
