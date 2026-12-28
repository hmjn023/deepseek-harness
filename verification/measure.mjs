// Each phase owns a new Vitest process. Keep --only selection and the dry-run
// cache in mutator, but avoid serializing the full mutant-by-test matrix.
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { formatMutationTestingJson, runMutation } from '@mizchi/mutator'
import { hasDecorators } from './report.mjs'
import { load } from './targets.mjs'

const [name, dir, stage, ...ids] = process.argv.slice(2)
const target = load(name)
const root = process.cwd()
const report = await runMutation({
  // Isolate verdicts from releases that instrumented emitted decorator helpers.
  snapshotPath: hasDecorators(target.sources)
    ? resolve('.mutator/verification', name, 'before-decorators.json') : undefined,
  root, include: target.sources, configFile: resolve('verification/vitest.config.ts'),
  concurrency: 2, maxWorkers: 2, typecheck: false,
  timeBudget: stage === 'plan' ? 1 : undefined,
  only: ids.length ? new Set(ids) : undefined,
  log: message => console.error(message),
})
const result = formatMutationTestingJson(report, root)
// Large parameterized suites can exceed V8's maximum string length when
// coveredBy repeats thousands of test names for every candidate.
for (const file of Object.values(result.files)) {
  for (const mutant of file.mutants) delete mutant.coveredBy
}
mkdirSync(dir, { recursive: true })
writeFileSync(dir + '/summary.json', JSON.stringify({
  framework: result.framework, files: result.files, testFiles: result.testFiles, warnings: result.warnings,
}))
// Like mutator's CLI, exit on a completed run. Vitest can leave exitCode=1
// after a test fails against a mutant. A failed dry run rejects runMutation.
await new Promise(done => process.stderr.write('', done))
process.exit(0)
