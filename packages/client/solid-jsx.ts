/** Shared pre-transform for Solid leaves in both the source and tsc-emitted Client graphs. */
export function solidJsxPlugin() {
  return {
    name: 'dsh-solid-jsx',
    enforce: 'pre' as const,
    async transform(code: string, id: string) {
      if (!/\.solid\.[jt]sx$/u.test(id)) return null
      const { transform } = await import('@solidjs/compiler')
      const result = transform(code, { filename: id, generate: 'dom', sourceMap: true })
      return { code: result.code, map: result.map ?? null }
    },
  }
}
