import { existsSync } from 'node:fs'
import { mkdtemp, realpath } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

// Some fixtures override HOME to simulate the remote host.
const localHome = homedir()

/** Allocate a fixture for root discovery when the system temp directory may itself be in a checkout. */
export async function nonGitWorkspace(prefix = 'dsh-no-git-'): Promise<string> {
  return mkdtemp(join(await nonGitWorkspaceParent(), prefix))
}

/** Select the parent before padding a fixture path to its recorded length. */
export async function nonGitWorkspaceParent(): Promise<string> {
  for (const base of [tmpdir(), localHome]) {
    const parent = await realpath(base)
    let current = parent
    while (!existsSync(join(current, '.git'))) {
      const next = dirname(current)
      if (next === current) return parent
      current = next
    }
  }
  throw new Error('Both the temporary directory and home are inside Git checkouts')
}
