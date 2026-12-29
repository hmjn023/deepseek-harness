import { readFileSync } from 'node:fs'
import { defineConfig } from 'tsdown'
import { EXEC_HOST_CAPABILITIES, EXEC_HOST_PROTOCOL_VERSION } from './src/protocol.ts'

const { version } = JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8')) as { version: string }
const { engines } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { engines: { node: string } }
const daemonBanner = `// dsh-exec-host-daemon ${JSON.stringify({ version, protocol: EXEC_HOST_PROTOCOL_VERSION, capabilities: EXEC_HOST_CAPABILITIES, node: engines.node })}`

const shared = { outDir: 'lib', format: ['esm'], platform: 'node', target: 'es2024', fixedExtension: false, dts: false, clean: false } as const

export default defineConfig([
  { ...shared, entry: { index: 'lib/types/index.js' } },
  // The daemon is copied alone to the remote machine, so it bundles every dependency.
  {
    ...shared, entry: { daemon: 'lib/types/daemon-entry.js' }, noExternal: [/.*/],
    // SSH reads metadata from line one. Rolldown otherwise emits the entry's v8 ignore pragma before the banner.
    outputOptions: { inlineDynamicImports: true, comments: { annotation: false }, banner: daemonBanner },
  },
])
