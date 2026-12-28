/** Manifest-only selection for builds that can skip running the TypeScript analyzer. */

import { existsSync, globSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { hasTypertExport } from '../packages/typert/generator/src/workspace.ts'

/** Only these files may be removed when a publisher retires its last Host export. */
export const HOST_ARTIFACT_FILES = [
  'typert.host.js',
  'typert.host.d.ts',
  'typert.remote-client.js',
  'typert.remote-client.d.ts',
  'typert.remote-client.d.ts.map',
] as const

interface Contributor {
  readonly dir: string
  readonly publishes: boolean
}

/**
 * Include former publishers while their generated files remain on disk. A selective
 * pass can then retire those files even after the last export has disappeared.
 * @param root - workspace root.
 * @returns Host artifact owners by exact package name.
 */
export function typertContributors(root: string): ReadonlyMap<string, Contributor> {
  const result = new Map<string, Contributor>()
  for (const path of globSync('packages/*/*/package.json', { cwd: root }).sort()) {
    const dir = join(root, dirname(path))
    const manifest = JSON.parse(readFileSync(join(root, path), 'utf8')) as { name?: unknown; exports?: unknown }
    const publishes = hasTypertExport(manifest.exports)
    if (!publishes && !HOST_ARTIFACT_FILES.some(file => existsSync(join(dir, 'lib', file)))) continue
    if (typeof manifest.name !== 'string' || !manifest.name) throw new Error(`Missing Typert package name in ${path}`)
    if (result.has(manifest.name)) throw new Error(`Duplicate Typert package name: ${manifest.name}`)
    result.set(manifest.name, { dir, publishes })
  }
  return result
}
