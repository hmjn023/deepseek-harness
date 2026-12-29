/** Exercise the fallback independently of diff's fast paths and the machine's speed. */
import { structuredPatch } from 'diff'
import { expect, it, vi } from 'vitest'
import { compareText } from '../src/compare.ts'

// An exhausted time budget makes structuredPatch return undefined.
vi.mock('diff', () => ({ structuredPatch: vi.fn(() => undefined) }))

it('degrades to whole-file replacement once the timeout passes', () => {
  const before = Array.from({ length: 4000 }, (_, i) => `old ${i}`).join('\n')
  const after = Array.from({ length: 4000 }, (_, i) => `new ${i}`).join('\n')
  const result = compareText(before, after, 1)
  expect(structuredPatch).toHaveBeenCalledWith('', '', `${before}\n`, `${after}\n`, undefined, undefined, expect.objectContaining({ timeout: 1 }))
  expect(result.coarse).toBe(true)
  expect(result).toMatchObject({ added: 4000, deleted: 4000 })
  expect(result.hunks).toHaveLength(1)
  expect(result.hunks[0]).toMatchObject({ oldStart: 1, oldLines: 4000, newStart: 1, newLines: 4000 })
  expect(result.hunks[0]!.lines[0]).toBe('-old 0')
  expect(result.hunks[0]!.lines.at(-1)).toBe('+new 3999')
  const created = compareText(null, `${after}\n${before}`, 1)
  expect(created.coarse).toBe(true)
  expect(created).toMatchObject({ added: 8000, deleted: 0, hunks: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: 8000 }] })
})
