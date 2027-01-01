import type { SlotRendererHost, StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'

/** One winner or a failed cell, distinguished from a naturally empty outlet. */
export interface SlotRow {
  readonly entry: StoredEntry | undefined
  readonly id?: string | undefined
  readonly matched?: unknown
}

/** Routing inputs shared by both renderers. */
export interface SlotSelection {
  readonly kind: 'list' | 'single' | 'keyed' | 'chain'
  readonly only?: string | undefined
  readonly entryKey?: string | undefined
  readonly owner: object
}

/**
 * Resolve the visible registrations without mounting decliners or losing failed cells.
 * @param host - live Slot ledger.
 * @param key - outlet being rendered.
 * @param input - routing arguments for this occurrence.
 * @returns ordered rows, including an empty array for natural fallback.
 */
export function selectSlotRows(host: SlotRendererHost, key: string, input: SlotSelection): readonly SlotRow[] {
  const entries = host.entriesOf(key)
  if (input.kind === 'chain') {
    for (const entry of entries) {
      try {
        const matched = (entry.select as (owner: object) => unknown)(input.owner)
        if (matched !== null) return [{ entry, matched }]
      } catch (error) {
        // Selection precedes the boundary. A faulty selector must not black out its siblings.
        console.error(
          `chain selector crashed in '${key}' (${entry.registrant ?? 'unknown registrant'}), treating as declined:`,
          error)
      }
    }
    return []
  }
  const winners = host.entriesOfSlot(key)
  if (input.kind === 'single') return entries.length ? [{ entry: winners[0] }] : []
  if (input.kind === 'keyed') {
    const matches = (entry: StoredEntry) => entry.options.key === input.entryKey
    const entry = winners.find(matches)
    return entry || entries.some(matches) ? [{ entry }] : []
  }
  const rows = winners.map((entry): SlotRow & { order: number } => ({
    entry, id: entry.options.id, order: entry.options.order ?? 0,
  }))
  const ids = new Set(rows.map(row => row.id))
  for (const { options } of entries) {
    if (ids.has(options.id)) continue
    ids.add(options.id)
    rows.push({ entry: undefined, id: options.id, order: options.order ?? 0 })
  }
  rows.sort((a, b) => a.order - b.order)
  return input.only === undefined ? rows : rows.filter(row => row.id === input.only)
}
