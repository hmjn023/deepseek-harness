/** @jsxImportSource @solidjs/web */
import { createEffect, createMemo, createSignal, createUniqueId, For, onCleanup, Show, untrack, type Accessor } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import type { TurnRailItem } from './turn-rail-items.ts'
import css from './TurnNavigator.module.css'

export interface TurnNavigatorProps {
  readonly items: readonly TurnRailItem[]
  readonly activeTurn: number | null
  /** Turn whose jump is still paging history in; its mark pulses. */
  readonly busyTurn: number | null
  readonly onNavigate: (item: TurnRailItem) => void
  readonly onHiddenBlur?: () => void
  readonly t: ChatViewSlotProps['t']
}

/** Imperative controls for known turns; unknown turn numbers are ignored. */
export interface TurnNavigatorHandle {
  /** @param turn - turn to activate through the navigation callback. */
  activateTurn(turn: number): void
  /** @param turn - turn to center in the rail without navigating the transcript. */
  scrollToTurn(turn: number): void
}

/** Fixed pitch between neighbouring marks; overflow scrolls inside the frame. */
const TURN_SPACING_PX = 10
/** Rail padding above the first mark and below the last one, per end. */
const RAIL_INSET_PX = 6
/** Fade band the mask reserves at a scrollable end. */
const FADE_PX = 24

function preferredScrollBehavior(): 'auto' | 'smooth' {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth'
}

const OVERSCAN = 3
const EDGE = RAIL_INSET_PX - TURN_SPACING_PX / 2

function center(index: number): number {
  return index * TURN_SPACING_PX + RAIL_INSET_PX
}

/** The marks have a fixed pitch, so neither layout reads nor per-row observers are needed. */
function visibleMarks(items: readonly TurnRailItem[], offset: number, height: number, focused: number | undefined) {
  if (height <= 0) return []
  const first = Math.max(0, Math.floor((offset - EDGE) / TURN_SPACING_PX) - OVERSCAN)
  const end = Math.min(items.length, Math.ceil((offset + height - EDGE) / TURN_SPACING_PX) + OVERSCAN)
  const indices = new Set<number>()
  for (let i = first; i < end; i++) indices.add(i)
  // Keep the focused control and its Tab neighbours even when the viewport moves away.
  if (focused !== undefined) {
    for (let i = Math.max(0, focused - 1); i <= Math.min(items.length - 1, focused + 1); i++) indices.add(i)
  }
  const visible: Array<{ index: number; item: TurnRailItem }> = []
  for (const index of [...indices].sort((a, b) => a - b)) {
    const item = items[index]
    if (item) visible.push({ index, item })
  }
  return visible
}

type RailInputs = TurnNavigatorProps & { controls: { current: TurnNavigatorHandle | null } }

/**
 * Follow the active Turn while leaving pointer navigation and keyboard focus undisturbed.
 * @param props - ordered items, focus callbacks and the owner-facing controls.
 * @returns the virtualized turn rail and its floating preview.
 */
export function TurnRail(props: Accessor<RailInputs>): JSX.Element {
  const [previewTurn, setPreview] = createSignal<number | null>(null)
  const [focusedTurn, setFocus] = createSignal<number | null>(null)
  const [offset, setOffset] = createSignal(0)
  const [height, setHeight] = createSignal(0)
  const previewId = createUniqueId()
  const items = createMemo(() => props().items)
  const count = createMemo(() => items().length)
  const size = createMemo(() => count() * TURN_SPACING_PX + 2 * EDGE)
  const indexes = createMemo(() => new Map(items().map((item, index) => [item.turn, index])))
  const indexOf = (turn: number | null) => turn === null ? undefined : indexes().get(turn)
  const active = createMemo(() => indexOf(props().activeTurn))
  const focused = createMemo(() => indexOf(focusedTurn()))
  const marks = createMemo(() => visibleMarks(items(), offset(), height(), focused()))
  const preview = createMemo(() => marks().find(row => row.item.turn === previewTurn()))
  let scroller!: HTMLDivElement
  let pointerInside = false
  let placed = false

  const target = (index: number, viewport: number) =>
    Math.max(0, Math.min(size() - viewport, center(index) - viewport / 2))
  const scrollTo = (index: number, behavior: ScrollBehavior) => {
    if (!height()) return
    const top = target(index, height())
    if (top !== scroller.scrollTop) scroller.scrollTo({ top, behavior })
  }
  const { controls } = untrack(props)
  controls.current = {
    activateTurn(turn) {
      const index = indexOf(turn)
      const item = index === undefined ? undefined : items()[index]
      if (item) props().onNavigate(item)
    },
    scrollToTurn(turn) {
      const index = indexOf(turn)
      if (index !== undefined) scrollTo(index, preferredScrollBehavior())
    },
  }
  onCleanup(() => { controls.current = null })

  createEffect(() => scroller, () => {
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const next = Math.round(entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height)
      if (!placed && next > 0) {
        placed = true
        scroller.scrollTop = target(active() ?? 0, next)
        setOffset(scroller.scrollTop)
      }
      setHeight(next)
    })
    observer.observe(scroller, { box: 'border-box' })
    return () => { observer.disconnect() }
  })
  createEffect(() => ({ index: active(), count: count(), viewport: height() }), (next, previous) => {
    const { index, viewport } = next
    if (!viewport || !previous?.viewport || index === undefined || pointerInside) return
    const position = center(index) - scroller.scrollTop
    if (position >= FADE_PX && position <= viewport - FADE_PX) return
    const sameExtent = next.count === previous.count && viewport === previous.viewport
    untrack(() => { scrollTo(index, sameExtent ? preferredScrollBehavior() : 'instant') })
  })

  // Moving a keyed button ahead of its former siblings can drop DOM focus during
  // reconciliation. Capture the focused control before the move and restore it only
  // if the browser lost focus and the same button remains in the rail afterwards.
  createEffect(() => {
    if (focused() === undefined) return
    marks()
    const button = document.activeElement
    return button instanceof HTMLButtonElement && scroller.contains(button) ? button : undefined
  }, (button) => {
    if (button?.isConnected && document.activeElement === document.body && scroller.contains(button)) {
      button.focus({ preventScroll: true })
    }
  })

  const focus = (turn: number | null) => { setFocus(turn); setPreview(turn) }
  return <nav class={css.frame} aria-label={props().t('chat.turnNavigation.label')}
    onFocusOut={(event) => {
      if (event.relatedTarget === null && getComputedStyle(event.currentTarget).display === 'none') props().onHiddenBlur?.()
    }}
    onPointerEnter={() => { pointerInside = true }}
    onPointerLeave={() => { pointerInside = false; setPreview(null) }}>
    <div ref={scroller} class={[css.scroller, offset() > 1 && css.fadeTop,
      offset() < size() - height() - 1 && css.fadeBottom].filter(Boolean).join(' ')}
    onScroll={() => { setOffset(scroller.scrollTop) }}>
      <div class={css.marks} style={{ height: `${size()}px` }}>
        <For each={marks()} keyed={row => row.item.turn}>
          {(row) => {
            const item = () => row().item
            const current = () => item().turn === props().activeTurn
            const busy = () => item().turn === props().busyTurn
            const hovered = () => item().turn === previewTurn()
            return <button data-index={row().index} type="button"
              style={{ transform: `translateY(${row().index * TURN_SPACING_PX + EDGE}px)` }}
              class={[css.mark, item().anchor.kind === 'unloaded' && css.markUnloaded,
                current() ? css.markActive : hovered() && css.markPreview, busy() && css.markBusy].filter(Boolean).join(' ')}
              aria-label={props().t(item().anchor.kind === 'loaded' ? 'chat.turnNavigation.jump' : 'chat.turnNavigation.jumpLoad',
                { turn: item().turn })}
              aria-current={current() ? 'true' : undefined}
              aria-busy={busy() ? 'true' : undefined}
              aria-describedby={hovered() ? previewId : undefined}
              onPointerMove={() => { setPreview(item().turn) }}
              onClick={() => { props().onNavigate(item()) }}
              onFocus={() => { focus(item().turn) }}
              onBlur={() => { focus(null) }} />
          }}
        </For>
      </div>
    </div>
    <Show when={preview()}>{row =>
      <div id={previewId} role="tooltip" class={css.preview}
        style={{ '--turn-preview-center': `${center(row().index) - offset()}px` }}>
        <div class={css.previewPrompt}>
          {row().item.prompt || props().t('chat.turnNavigation.turn', { turn: row().item.turn })}
        </div>
        {row().item.response && <div class={css.previewResponse}>{row().item.response}</div>}
      </div>
    }</Show>
  </nav>
}
