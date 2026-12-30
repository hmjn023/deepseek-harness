import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import { outsideTempWorkspaceParent } from '../../../../../scripts/snapshot-workspace-parent.ts'

/** Exercise the workspace grant independently of the writable temporary directories. */
export async function confinedWorkspace() {
  const parent = await mkdtemp(join(outsideTempWorkspaceParent(), '.dsh-exec-host-'))
  onTestFinished(() => rm(parent, { recursive: true, force: true }))
  const root = await realpath(parent)
  const workspaceRoot = join(root, 'workspace')
  await mkdir(workspaceRoot)
  return { workspaceRoot, allowed: join(workspaceRoot, 'inside.txt'), denied: join(root, 'denied.txt') }
}
