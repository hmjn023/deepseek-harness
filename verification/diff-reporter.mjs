/** Vitest 4 reporter. Keep identifiers and counts, never failure messages or captured output. */
import { writeFileSync } from 'node:fs'

function identity(file, task) {
  const parts = []
  for (let item = task; item.type !== 'module'; item = item.parent) parts.unshift(item.name)
  return { file, name: parts.join(' > ') }
}

/** Include suite and collection errors separately, including modules with no collected tests. */
export default class DiffReporter {
  onTestRunEnd(modules, errors, reason) {
    const report = { reason, errors: errors.length, files: [], passed: 0, skipped: 0, failures: [], suiteFailures: [] }
    for (const mod of modules) {
      const file = mod.relativeModuleId.replaceAll('\\', '/')
      report.files.push(file)
      for (const suite of [mod, ...mod.children.allSuites()]) {
        if (suite.errors().length) report.suiteFailures.push(identity(file, suite))
      }
      for (const task of mod.children.allTests()) {
        const { state } = task.result()
        if (state === 'failed') report.failures.push(identity(file, task))
        else if (state === 'passed') report.passed++
        else report.skipped++
      }
    }
    writeFileSync(process.env.DSH_DIFF_REPORT, JSON.stringify(report), { flag: 'wx' })
  }
}
