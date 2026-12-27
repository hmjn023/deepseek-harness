import { existsSync, globSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, relative, resolve, sep } from 'node:path'
import { z } from 'zod'

const nameSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/).refine(name => name !== 'all')
const pattern = z.string().regex(/^(packages|apps|scripts)\/(?!.*\.\.)[^\\]+$/)
const schema = z.strictObject({
  seed: z.number().int().default(1701),
  sources: z.array(pattern).min(1),
  tests: z.array(pattern).min(1),
  sample: z.string().regex(/^[a-z0-9_-]+\.sample\.json$/).optional(),
})
export const readJson = file => JSON.parse(readFileSync(file, 'utf8'))
const unix = file => file.split(sep).join('/')
export const names = () => readdirSync('verification/targets')
  .filter(file => /^[a-z0-9_-]+\.json$/.test(file)).map(file => basename(file, '.json')).sort()

export function expand(patterns) {
  const files = patterns.flatMap(glob => {
    const matches = globSync(glob, { exclude: ['**/*.d.ts', '**/node_modules/**'] })
    if (!matches.length) throw new Error('No files matched ' + glob)
    return matches.map(unix)
  })
  return [...new Set(files)].sort()
}

export function load(name) {
  nameSchema.parse(name)
  const target = schema.parse(readJson('verification/targets/' + name + '.json'))
  const tests = expand(target.tests)
  const models = globSync(['verification/models/' + name + '.tla.ts', 'verification/models/' + name + '-*.tla.ts']).map(unix).sort()
  return {
    ...target, name, tests, models, sources: expand(target.sources),
    oracles: tests.filter(file => /\.oracle(?:\.(?:host|client))?\.spec\.tsx?$/.test(file)),
    seed: process.env.ORACLE_SEED ?? String(target.seed),
  }
}

export function init(path, alias) {
  const root = unix(relative(process.cwd(), resolve(path)))
  if (!/^(packages\/[^/]+|apps)\/[^/]+$/.test(root) || !existsSync(root + '/package.json')) {
    throw new Error('Expected packages/<group>/<package> or apps/<app>')
  }
  const name = nameSchema.parse(alias ?? basename(root))
  const sources = [root + '/src/**/*.{ts,tsx}']
  const tests = [root + '/tests/**/*.spec.{ts,tsx}']
  expand(sources)
  expand(tests)
  const file = 'verification/targets/' + name + '.json'
  writeFileSync(file, JSON.stringify({ sources, tests }, null, 2) + '\n', { flag: 'wx' })
  console.log('Created', file, '— pnpm run verify:list', name)
}

// Test fixtures may import another workspace through a relative path. Include
// every package owning a selected test or source, then follow local dependencies.
export function workspace() {
  const roots = new Map()
  const byName = new Map()
  for (const file of globSync(['packages/*/*/package.json', 'apps/*/package.json'])) {
    const root = unix(file).slice(0, -'/package.json'.length)
    const pkg = readJson(file)
    byName.set(pkg.name, root)
    roots.set(root, Object.keys({
      ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies,
    }))
  }
  return new Map([...roots].map(([root, deps]) => [root, deps.map(dep => byName.get(dep)).filter(Boolean)]))
}

export function affected(target, files, graph) {
  const roots = new Set([...target.sources, ...target.tests].map(file => file.split(/\/(src|tests)\//)[0]))
  for (const root of roots) {
    for (const dep of graph.get(root) ?? []) roots.add(dep)
  }
  return files.some(file => {
    if (file.startsWith('verification/targets/')) return file.startsWith('verification/targets/' + target.name + '.')
    if (file.startsWith('verification/models/')) {
      return file.endsWith('/tsconfig.json') || file.startsWith('verification/models/' + target.name + '.')
        || file.startsWith('verification/models/' + target.name + '-')
    }
    const root = file.match(/^(packages\/[^/]+\/[^/]+|apps\/[^/]+)\//)?.[1]
    return !root || !graph.has(root) || roots.has(root)
  })
}
