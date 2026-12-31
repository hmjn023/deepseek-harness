import { createEffect, createMemo, createSignal, onCleanup, type Accessor } from 'solid-js'
import { writeClipboard } from './clipboard.ts'

interface CodeCard<T> {
  copied: Accessor<boolean>
  wrapped: Accessor<boolean>
  expanded: Accessor<boolean>
  hidden: Accessor<number>
  head: Accessor<readonly T[]>
  tail: Accessor<readonly T[]>
  copy: () => void
  wrap: () => void
  fold: () => void
}

/**
 * Keep fold, wrapping and clipboard feedback independent of the visible slice.
 * @param host - Original card element.
 * @param rows - Complete source including any hidden rows.
 * @param maxLines - Height cap in rows.
 * @param copyText - Plain text projection of the full source.
 * @returns Reactive visible slices and commands for the card controls.
 */
export function createCodeCard<T>(host: HTMLDivElement, rows: Accessor<readonly T[]>,
  maxLines: Accessor<number>, copyText: (items: readonly T[]) => string): CodeCard<T> {
  const [expanded, setExpanded] = createSignal(false)
  const [copied, setCopied] = createSignal(false)
  const [wrapped, setWrapped] = createSignal(false)
  createEffect(wrapped, (value) => { host.dataset.codeWrap = String(value) })
  let timer: number | undefined
  let disposed = false
  let writing = false
  onCleanup(() => {
    disposed = true
    window.clearTimeout(timer)
  })
  async function copy() {
    if (writing || copied()) return
    writing = true
    const current = rows()
    try {
      const ok = await writeClipboard(copyText(current))
      if (!ok || disposed || current !== rows()) return
      setCopied(true)
      timer = window.setTimeout(() => { setCopied(false) }, 1000)
    } finally {
      writing = false
    }
  }
  const hidden = () => rows().length - maxLines()
  const capped = () => hidden() > 0 && !expanded()
  const head = createMemo(() => capped() ? rows().slice(0, Math.ceil(maxLines() / 2)) : rows())
  const tail = createMemo(() => capped() ? rows().slice(rows().length - Math.floor(maxLines() / 2)) : [])
  return {
    copied, wrapped, expanded, hidden, head, tail,
    copy: () => { void copy() },
    wrap: () => { setWrapped(value => !value) },
    fold: () => { setExpanded(value => !value) },
  }
}
