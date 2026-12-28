import { COVERAGE_EXEMPT_ENV, coverageExemptHeavySuites } from './coverage-exempt.ts'

/** All unit suites before platform and coverage exclusions. */
export const unitTestGlobs = [
  'packages/*/*/tests/**/*.spec.{ts,tsx}',
  // Vendor packages carry their own suites (conformance, goldens, decode
  // fixtures). They are deliberately outside the coverage gate: coverage
  // measures `packages/*/*/src`, so nothing here is instrumented or thresholded.
  'vendor/*/tests/**/*.spec.{ts,tsx}',
  'vendor/im/*/tests/**/*.spec.{ts,tsx}',
  'apps/*/tests/**/*.spec.{ts,tsx}',
  'scripts/**/*.spec.ts',
  'website/tests/**/*.spec.ts',
]

/** Windows coverage and unit tests omit these packages, with selected SSH tests retained. */
export const windowsUnsupportedPackages = [
  // Bash-requiring suites (a real POSIX shell is unavailable on Windows).
  // The pwsh-requiring suites (pwsh-local, tool-pwsh) deliberately stay
  // INCLUDED: PowerShell ships with Windows, so they run natively here.
  // This explicit list (not a 'packages/shell/*' glob) keeps
  // packages/shell/shell — the Service Definition package — running on Windows.
  'packages/shell/bash-local',
  'packages/shell/bash-sandbox',
  'packages/shell/tool-bash',
  'packages/experimental/hook-protocol',
  'packages/experimental/hooks-claude-code',
  'packages/experimental/hooks-codex',
  'packages/terminal/terminal-bash',
  'packages/sandbox/sandbox-local',
  // Registers nothing on Windows, whose process confinement ignores additional writable directories.
  'packages/experimental/sandbox-policy-git',
  // OpenSSH multiplexing and Unix-socket helper streams require POSIX endpoints.
  'packages/ssh/*',
  // Execution host fixtures exercise POSIX SSH commands and process-group cleanup.
  'packages/experimental/exec-host',
  'packages/experimental/exec-host-local',
  'packages/experimental/exec-host-ssh-config',
  'packages/experimental/exec-host-ssh',
  // Composition tests start execution host daemons through the POSIX-tested execution host providers.
  'packages/experimental/exec-host-policy',
]

const windowsUnsupportedTests = [
  ...windowsUnsupportedPackages.map(path => path === 'packages/experimental/exec-host-ssh'
    ? `${path}/tests/**/!(windows-launch|runtime-platform|node-runtime).spec.ts`
    : `${path}/tests/**/*.spec.ts`),
  'packages/subprocess/subprocess/tests/**/*.spec.ts',
  'packages/subprocess/subprocess-local/tests/local.spec.ts',
  'packages/subprocess/subprocess-local/tests/process-inspector.spec.ts',
  'packages/subprocess/subprocess-local/tests/spawn.spec.ts',
  'packages/subprocess/subprocess-local/tests/terminal.spec.ts',
  // Oracle-diff suites: they compare the worker's POSIX path/url faces
  // against the host Node's own answers, which are win32 semantics on
  // Windows. The worker always speaks POSIX; the Linux lanes hold the diff.
  'packages/experimental/webworker-runtime/tests/node/path-diff.spec.ts',
  'packages/experimental/webworker-runtime/tests/node/shim-diff.spec.ts',
  // The subprocess ladder over the worker's child_process face: its kill
  // rung reaches the in-worker process table through `process.kill`,
  // which the ladder's win32 branch replaces with taskkill-by-real-pid —
  // undeliverable to a table pid. The worker host always reports 'linux',
  // so the Linux lanes hold the ladder.
  'packages/experimental/webworker-runtime/tests/node/child-process.spec.ts',
  // Remote file and search functions run with POSIX paths, modes, and permission failures; the remote
  // execution host daemons they target are POSIX-tested, and the Linux and macOS lanes hold these suites.
  'packages/fs/fs-exec-host/tests/exec-host.spec.ts',
  'packages/fs/tool-fs/tests/exec-host.spec.ts',
  'packages/fs/tool-fs-search/tests/exec-host.spec.ts',
]

// These suites compare against or assemble the Worker's fixed Linux platform.
// Host-native Windows and macOS behavior is not their oracle.
const nonLinuxWebWorkerTests = [
  'packages/experimental/webworker-runtime/tests/node/fs-watch-stream.spec.ts',
  'packages/experimental/webworker-runtime/tests/node/sandbox-stack.spec.ts',
]

/**
 * Globs excluded from both Vitest unit projects and the affected-test inventory.
 * Process-bound suites still run in their own project.
 * @param platform - Host platform used for test collection.
 * @param coverageExemptRaw - The instrumented gate runs heavy suites separately.
 * @returns File patterns to omit before selecting tests.
 */
export function unitProjectExcludes(platform = process.platform, coverageExemptRaw = process.env[COVERAGE_EXEMPT_ENV]): string[] {
  if (coverageExemptRaw !== undefined && coverageExemptRaw !== '' && coverageExemptRaw !== '1') {
    throw new Error(`vitest config: ${COVERAGE_EXEMPT_ENV} must be '1' or unset, got ${JSON.stringify(coverageExemptRaw)}.`)
  }
  const excludes: string[] = []
  if (platform === 'win32') excludes.push(...windowsUnsupportedTests)
  if (platform !== 'linux') excludes.push(...nonLinuxWebWorkerTests)
  if (coverageExemptRaw === '1') excludes.push(...coverageExemptHeavySuites.map(suite => suite.exclude))
  return excludes
}
