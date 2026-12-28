/** Classify bare workspace imports without loading a compiler. */
import { isBuiltin } from 'node:module'

/**
 * Read the bare package name of one module specifier.
 * @param specifier - module specifier text.
 * @returns the package name, or undefined for paths, builtins, and non-package specifiers.
 */
export function packageNameOf(specifier: string): string | undefined {
  if (isBuiltin(specifier) || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('#')
    || specifier.includes(':') || specifier.includes('*')) {
    return undefined
  }
  const parts = specifier.split('/')
  if (!specifier.startsWith('@')) return parts[0]
  return parts.length >= 2 ? parts.slice(0, 2).join('/') : undefined
}
