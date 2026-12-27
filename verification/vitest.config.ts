import { defineConfig } from 'vitest/config'
import base from '../vitest.config.ts'
import { vitestExecArgv } from '../vitest.shared.ts'

const files = process.env.DSH_VERIFY_TESTS
if (!files) throw new Error('Use pnpm run verify:test <target> to select a suite.')

export default defineConfig({
  ...base,
  plugins: [base.plugins, {
    name: 'verification-mutation-order',
    configResolved(config) {
      // Match the planner's TypeScript offsets before decorator compilation
      // rewrites classes and inserts helpers.
      const plugin = config.plugins.find(p => p.name === 'mutator:instrument')
      if (plugin && typeof plugin.transform === 'function') {
        plugin.transform = { order: 'pre', handler: plugin.transform }
      }
    },
  }],
  test: {
    ...base.test,
    projects: undefined,
    execArgv: vitestExecArgv,
    // Instrumented integration tests can exceed the normal five-second budget.
    testTimeout: 30000,
    hookTimeout: 30000,
    pool: 'forks',
    include: JSON.parse(files) as string[],
  },
})
