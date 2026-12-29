import { existsSync, globSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { UserConfigExport } from 'tsdown'
import { workspacePackageGlobs } from './workspace-package-globs.ts'

/**
 * Restrict tsdown discovery to exact workspace directories while retaining local config loading.
 * @param root - Repository root containing the workspace manifests.
 * @param client - Whether packages need a local config to supply their Client entry.
 * @param selection - DSH_BUILD_DIRS, a JSON array of repository-relative directories, absent for a full build.
 * @returns Workspace patterns in the same order as the full build.
 * @throws When any selected directory is outside the requested workspace.
 */
export function tsdownWorkspace(root: string, client: boolean, selection: string | undefined): string[] {
  const manifests = globSync(['vendor/*/package.json', 'vendor/im/*/package.json', 'packages/*/*/package.json'], { cwd: root })
  const workspace = [...workspacePackageGlobs(manifests), 'apps/cli']
  if (!client) workspace.push('apps/desktop-host')
  if (selection === undefined) return workspace

  let dirs: unknown
  try {
    dirs = JSON.parse(selection)
  } catch (cause) {
    throw new Error('tsdown: DSH_BUILD_DIRS must be valid JSON', { cause })
  }
  if (!Array.isArray(dirs) || dirs.length === 0 || !dirs.every(dir => typeof dir === 'string')) {
    throw new Error('tsdown: DSH_BUILD_DIRS must be a nonempty array of directories')
  }
  const selected = new Set<string>(dirs)
  for (const dir of selected) {
    if (!workspace.includes(dir) || (client && !existsSync(join(root, dir, 'tsdown.config.ts')))) {
      throw new Error(`tsdown: invalid DSH_BUILD_DIRS directory for ${client ? 'client' : 'host'}: ${dir}`)
    }
  }
  return workspace.filter(dir => selected.has(dir))
}

/**
 * Inspect package entries without starting a build or a watcher.
 * @param path - Absolute path to the package config.
 * @param env - Build variables supplied to the config factory.
 * @returns The package's resolved build configurations.
 */
export async function inspectTsdownConfig(path: string, env: Record<string, string>) {
  const loaded = await import(pathToFileURL(path).href) as { default: UserConfigExport }
  const config = await loaded.default
  const value = typeof config === 'function' ? await config({ env }, {
    ci: false,
    watch: {
      async close() {},
      restart() { return Promise.reject(new Error('Static config inspection cannot restart a build')) },
    },
  }) : config
  return Array.isArray(value) ? value : [value]
}
