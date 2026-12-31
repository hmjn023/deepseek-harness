/** Build rule of the Web and Desktop browser shell. Shared renderers belong to Client rows. */
import type { Plugin } from 'vite'

const REACT_SPECIFIER = /^react(?:-dom)?(?:\/|$)/u
const SOLID_SPECIFIER = /^(?:solid-js|@solidjs\/(?:web|signals))(?:\/|$)/u

/**
 * Reject direct and transitive imports that bundle a second rendering runtime in the shell.
 * @returns Vite plugin for one bundle. The page and workers each take their own instance.
 */
export function rejectShellRenderers(): Plugin {
  return {
    name: 'dsh-reject-shell-renderers',
    enforce: 'pre',
    resolveId(source, importer) {
      const runtime = REACT_SPECIFIER.test(source) ? 'React' : SOLID_SPECIFIER.test(source) ? 'Solid' : undefined
      if (runtime === undefined) return null
      this.error(
        `web shell: ${importer ?? 'a build entry'} imports ${JSON.stringify(source)}. `
        + `The @deepseek-ai/dsh-client-ui-${runtime.toLowerCase()} Client row supplies ${runtime} through the module table. `
        + `Move the ${runtime} code into a Client plugin package.`,
      )
    },
  }
}
