import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { load } from 'js-yaml'

const workflow = name => load(readFileSync('.github/workflows/' + name + '.yml', 'utf8'))

test('real API tests run only on manual requests and main or master pushes', () => {
  assert.deepEqual(workflow('e2e').on, {
    workflow_dispatch: null,
    push: { branches: ['main', 'master'] },
  })
})

test('the PR runs the merge against its event base without credentials or a second full Linux run', () => {
  const ci = workflow('fork-pr')
  assert.deepEqual(ci.on, { pull_request: null, workflow_dispatch: null })
  assert.equal(ci.env.PROFILE, "${{ github.event_name == 'pull_request' && 'pr' || 'full' }}")
  assert.deepEqual(ci.permissions, { contents: 'read' })
  assert.equal(ci.concurrency['cancel-in-progress'], "${{ github.event_name == 'pull_request' }}")
  assert.equal(ci.env.BASE_SHA, '${{ github.event.pull_request.base.sha || github.sha }}')
  assert.equal(ci.env.DSH_SNAPSHOT, 'replay')
  assert.equal(ci.jobs.plan.if, "github.repository == 'hmjn023/deepseek-harness'")
  assert.deepEqual(workflow('ci').on, { workflow_call: null })
  assert.equal(workflow('ci-master').jobs.linux.uses, './.github/workflows/ci.yml')
  for (const job of Object.values(ci.jobs)) {
    assert.equal(job['runs-on'], 'ubuntu-24.04')
    assert.deepEqual(job.steps[0].with, { 'fetch-depth': 0, 'persist-credentials': false })
    assert.doesNotMatch(JSON.stringify(job), /secrets\./)
    const commands = job.steps.filter(step => step.run?.includes('verify:diff'))
    assert.ok(commands.length)
    for (const step of commands) {
      assert.match(step.run, /verify:diff "\$BASE_SHA" --baseline "\$BASE_SHA" --profile "\$PROFILE"/)
      assert.equal(step['continue-on-error'], undefined)
    }
  }
  const affected = ci.jobs.affected
  assert.equal(affected.steps.find(step => step.name === 'Run affected tests').env.TMPDIR, '${{ runner.temp }}')
  assert.ok(ci.jobs.plan.steps.some(step => step.run === 'git diff --check "$BASE_SHA" HEAD'))
  assert.equal(affected.if, "github.event_name == 'workflow_dispatch' && needs.plan.outputs.lanes != '[]'")
  assert.equal(affected.strategy['fail-fast'], false)
  const browsers = affected.steps.find(step => step.run?.includes('playwright install'))
  assert.equal(browsers.if, "matrix.lane == 'web'")
  const upload = affected.steps.find(step => step.uses?.startsWith('actions/upload-artifact@'))
  assert.equal(upload.if, "always() && !cancelled() && matrix.lane != 'typecheck'")
  assert.equal(affected.steps.find(step => step.run === 'pnpm run typecheck').if, "matrix.lane == 'typecheck'")
  assert.equal(upload.with.path, '.mutator/verification/diff/run-*/summary.json')
})

test('only fixed, nonempty lanes reach the matrix even with multiline filenames', t => {
  const dir = mkdtempSync(join(tmpdir(), 'fork-ci-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const input = join(dir, 'plan.json')
  const output = join(dir, 'output')
  const summary = join(dir, 'summary')
  function run(lanes) {
    writeFileSync(input, JSON.stringify({ self: true, lanes }))
    writeFileSync(output, '')
    execFileSync(process.execPath, ['verification/fork-ci.mjs', input], {
      stdio: 'pipe', env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary },
    })
    return readFileSync(output, 'utf8')
  }
  const empty = { files: [], total: 2 }
  const changed = { files: ['one\nself=false'], total: 2 }
  assert.equal(run({ unit: empty, web: empty }), 'lanes=[]\nself=true\n')
  assert.equal(run({ unit: empty, web: changed }), 'lanes=["web"]\nself=true\n')
  assert.equal(run({ unit: changed, web: empty }), 'lanes=["unit","typecheck"]\nself=true\n')
  assert.equal(run({ unit: changed, web: changed }), 'lanes=["unit","web"]\nself=true\n')
  assert.doesNotMatch(readFileSync(summary, 'utf8'), /self=false/)
  assert.throws(() => run({ unit: empty }))
  assert.throws(() => run({ unit: empty, web: { ...changed, total: 0 } }))
})
