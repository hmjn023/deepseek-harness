/**
 * Compile Solid views in both the source and tsc-emitted Client graphs.
 * @param mixedBundle - Lower preserved React JSX in tsdown packages using the Solid DOM renderer.
 * @returns A shared Vite and tsdown plugin.
 */
export function solidJsxPlugin(mixedBundle = false) {
  return {
    name: 'dsh-solid-jsx',
    // Mixed packages preserve TSX for Solid. Compile the remaining JSX with the React transform.
    config: () => ({ oxc: { jsx: { runtime: 'automatic' as const } } }),
    enforce: 'pre' as const,
    async transform(code: string, id: string) {
      // tsc emits .jsx in mixed packages. Rolldown inherits preserve from their tsconfig.
      if (mixedBundle && /\.[jt]sx$/u.test(id) && !/\.solid\.[jt]sx$/u.test(id) && !id.includes('/node_modules/')) {
        const { transformWithOxc } = await import('vite')
        const result = await transformWithOxc(code, id, { jsx: { runtime: 'automatic' }, sourcemap: true })
        return { code: result.code, map: JSON.stringify(result.map) }
      }
      if (!/\.solid\.[jt]sx$/u.test(id)) return null
      const { transform } = await import('@solidjs/compiler')
      const result = transform(code, { filename: id, generate: 'dom', sourceMap: true })
      return { code: result.code, map: result.map ?? null }
    },
  }
}
