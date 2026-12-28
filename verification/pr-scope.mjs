import { existsSync } from 'node:fs'
import { join } from 'node:path'

// Only repository metadata. Nested .gitignore and translation fixtures may be test inputs.
export function metadata(file) {
  return file === '.gitignore' || file === '.github/AGENTS.md'
    || /^\.agents\/notes\/.*\.(?:md|i18n\.yaml)$/.test(file)
    || /^\.github\/issue-management\//.test(file)
    || (!file.includes('/tests/') && /(?:^|\/)README\.i18n\.yaml$/.test(file))
}

const owner = file => file.match(/^(packages\/[^/]+\/[^/]+|apps\/[^/]+|vendor\/im\/[^/]+|vendor\/[^/]+|website)\//)?.[1]
const smoke = ['apps/web/tests/startup-auto-selection.e2e.ts', 'apps/web/tests/composer-shortcuts.e2e.ts']

// Only trim consumer fan-out for ordinary source edits. Keep the complete impact plan
// for fixtures, scripts, removals, manifests and shared build configuration.
export function prScope(root, inputs, lane, impact, required = []) {
  const limit = lane === 'unit' ? 80 : 6
  if (impact.files.length <= limit || !inputs.length) return impact
  const owners = new Set()
  for (const file of inputs) {
    const dir = owner(file)
    if (file.startsWith('packages/typert/')) return impact
    if (!dir || !file.startsWith(dir + '/src/') || file.endsWith('.d.ts') || !existsSync(join(root, file))) return impact
    owners.add(dir)
  }
  const selected = new Set(required)
  if (lane === 'web') {
    for (const file of smoke) if (impact.files.includes(file)) selected.add(file)
  }
  for (const file of impact.files) {
    if (owners.has(owner(file)) && (lane === 'unit' || owner(file) !== 'apps/web')) selected.add(file)
  }

  // Prefer matching suite names before falling back to unrelated smoke coverage.
  const tokens = file => file.toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length >= 4)
  const keywords = new Set(inputs.flatMap(file => tokens(file.replace(/^.*?\/src\//, ''))).filter(word => word !== 'index'))
  for (const file of impact.files) {
    if (selected.size >= limit) break
    if (tokens(file.split('/').at(-1)).some(word => keywords.has(word))) selected.add(file)
  }

  // Spread remaining slots over consumers before taking a second test from one owner.
  const seen = new Set()
  for (const file of impact.files) {
    if (selected.size >= limit) break
    const dir = owner(file)
    if (!seen.has(dir)) selected.add(file)
    seen.add(dir)
  }
  for (const file of impact.files) {
    if (selected.size >= limit) break
    selected.add(file)
  }
  const files = impact.files.filter(file => selected.has(file))
  return { ...impact, files, deferred: impact.files.length - files.length }
}
