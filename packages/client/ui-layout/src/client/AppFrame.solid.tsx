/** @jsxImportSource @solidjs/web */
/**
 * Computes the frame's grid and resize handles. Each column owns its Session binding. The right track
 * reserves space for the independently positioned panel and can stay reserved during fullscreen.
 * @see [Understand the implementation](../../README.md#understand-the-implementation)
 */
import { createEffect, createMemo, createSignal, onCleanup, untrack, type Accessor } from 'solid-js'
import type { JSX } from '@solidjs/web'
import type { SolidSelectors, SolidProjection } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {
  HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import { CENTER_MIN, clampWidth, computeColumns, RIGHTBAR_DEFAULT_RATIO, RIGHTBAR_MAX_RATIO, RIGHTBAR_MIN, SIDEBAR_AUTO_COLLAPSE, SIDEBAR_COLLAPSED, SIDEBAR_DEFAULT, SIDEBAR_DRAWER_BREAKPOINT } from './columns.ts'
import { DocumentTitle } from './DocumentTitle.ts'
import type { createLayoutStore } from './stores.ts'
import css from './AppFrame.module.css'

/** Browser posture and sidebar occupancy supplied by the root registration. */
export interface AppFrameInjected {
  hooks: {
    foldedLandscape: HostObservable<boolean>
    /** Whether a plugin occupies the `sidebar` slot; an unoccupied frame reserves no sidebar column. */
    sidebarOccupied: HostObservable<boolean>
  }
}

/** Full composed props: runtime, child slots, store, locale, and injected posture. */
export type AppFrameProps =
  & PropsRuntime<'root'>
  & PropsRenderSlots<'sidebar' | 'main' | 'rightbar' | 'shell.bottom' | 'shell.overlay' | 'shell.leading'>
  & PropsStore<ReturnType<typeof createLayoutStore>>
  & PropsLocale<'common'>
  & InjectFace<AppFrameInjected>

type FrameInputs = Pick<AppFrameProps, 't' | 'actions' | 'renderSlot'> &
  SolidSelectors<Pick<AppFrameProps, 'useSessions' | 'usePanelInfo' | 'useStore' | 'useFoldedLandscape' | 'useSidebarOccupied'>>

/**
 * One drag handle: pointer capture, rAF-throttled dx reports against the drag-start origin.
 * A press that never leaves its origin reports nothing, so it cannot replace a
 * width preference with the rendered drag base.
 * `side` keys the hover-reveal CSS to the owning column.
 */
function DragHandle(props: { side: 'sidebar' | 'rightbar'; left: number; onStart: () => void; onDrag: (dx: number) => void; onEnd: () => void }) {
  const [dragging, setDragging] = createSignal(false, { ownedWrite: true })
  let origin = 0
  let latest = 0
  let moved = false
  let frame: number | null = null
  let capture: { element: HTMLDivElement; id: number } | null = null

  const endDrag = () => {
    const active = capture
    if (active === null) return
    capture = null
    if (frame !== null) { cancelAnimationFrame(frame); frame = null }
    if (active.element.hasPointerCapture(active.id)) active.element.releasePointerCapture(active.id)
    setDragging(false)
    props.onEnd()
  }
  onCleanup(endDrag)

  const onPointerDown = (e: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (e.button !== 0 || capture !== null) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    capture = { element: e.currentTarget, id: e.pointerId }
    origin = e.clientX
    latest = e.clientX
    moved = false
    props.onStart()
    setDragging(true)
  }
  const onPointerMove = (e: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (capture?.id !== e.pointerId) return
    latest = e.clientX
    if (e.clientX !== origin) moved = true
    if (!moved) return
    frame ??= requestAnimationFrame(() => {
      frame = null
      props.onDrag(latest - origin)
    })
  }
  const onPointerUp = (e: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (capture?.id !== e.pointerId) return
    if (moved || e.clientX !== origin) props.onDrag(e.clientX - origin)
    endDrag()
  }
  const onPointerCancel = (e: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (capture?.id === e.pointerId) endDrag()
  }

  return (
    <div
      class={css.handle}
      style={{ left: `${props.left}px` }}
      data-side={props.side}
      data-dragging={dragging() ? 'true' : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onPointerCancel}
    />
  )
}

/**
 * Mount the application grid and keep its six child outlets stable across layout updates.
 * @param props - live frame inputs and store bindings.
 * @param project - child outlet binder for the declaring Slot.
 * @returns the root frame.
 */
export function AppFrame(props: Accessor<FrameInputs>, project: SolidProjection): JSX.Element {
  const { selectStore, selectFoldedLandscape, selectSidebarOccupied, selectPanelInfo, selectSessions } = untrack(props)
  const info = selectStore(state => state.layoutInfo)
  const folded = selectFoldedLandscape(value => value)
  const occupied = selectSidebarOccupied(value => value)
  const panel = selectPanelInfo(value => value.activePanelId)
  const renderSlot = createMemo(() => props().renderSlot)
  DocumentTitle({ selectSessions, selectPanelInfo, productTitle: () => process.env.DSH_CLIENT_TITLE ?? props().t('brand.localBuild') })
  let frame!: HTMLDivElement
  createEffect(() => props().actions, (actions) => {
    const el = frame
    let raf: number | null = null
    let disposed = false
    const measure = () => {
      const width = el.getBoundingClientRect().width
      if (width > 0) actions.setViewportWidth(width)
    }
    measure()
    const observer = new ResizeObserver(() => {
      if (disposed) return
      raf ??= requestAnimationFrame(() => {
        raf = null
        measure()
      })
    })
    observer.observe(el)
    return () => {
      disposed = true
      observer.disconnect()
      if (raf !== null) cancelAnimationFrame(raf)
    }
  })

  const grid = createMemo(() => {
    const layoutInfo = info()
    const viewport = layoutInfo.viewportWidth
    const foldedLandscape = folded()
    const sidebarOccupied = occupied()
    const narrow = viewport < SIDEBAR_AUTO_COLLAPSE
    const windowsTitlebar = document.documentElement.hasAttribute('data-windows-titlebar')
    const drawer = sidebarOccupied && viewport < SIDEBAR_DRAWER_BREAKPOINT && !windowsTitlebar
    const centeredSidebar = foldedLandscape && viewport >= SIDEBAR_DRAWER_BREAKPOINT
    const sidebarCollapsed = !sidebarOccupied || (narrow ? !layoutInfo.narrowExpanded : layoutInfo.sidebar === 0)
    const drawerOpen = drawer && !sidebarCollapsed
    const sidebarPreference = sidebarCollapsed
      ? 0
      : layoutInfo.sidebar === 0 ? SIDEBAR_DEFAULT : layoutInfo.sidebar
    const rightbarPreference = layoutInfo.rightbar ?? viewport * RIGHTBAR_DEFAULT_RATIO
    // Desktop reopen controls occupy the frame's shell.leading seat (macOS) or
    // the Windows caption row; neither platform keeps an icon rail.
    const darwin = document.documentElement.dataset.platform === 'darwin'
    const collapsedWidth = !sidebarOccupied || drawer || darwin || windowsTitlebar ? 0 : SIDEBAR_COLLAPSED
    // Opening on a narrow frame collapses the left sidebar. Eligibility must
    // include that space before the occupant's first shown report arrives.
    const normal = computeColumns(
      viewport, !layoutInfo.rightbarShown && narrow ? 0 : sidebarPreference, rightbarPreference, collapsedWidth, centeredSidebar,
    )
    const cols = computeColumns(
      viewport, drawer ? 0 : sidebarPreference, layoutInfo.rightbarTrack ? rightbarPreference : 0, collapsedWidth, centeredSidebar,
    )
    // The rendered template lets the grid solve the squeeze natively: the centre
    // declares its protected minimum and the right column bids up to the clamped
    // preference, so a window resize lands in the same layout pass as the frame
    // edge. The JS solve lags the viewport by a ResizeObserver + rAF frame; when
    // it priced the squeeze itself, the centre column absorbed each width change
    // whole and was corrected two frames later — visible jitter. cols keeps only
    // the discrete decisions (track present, collapse state) and the drag base.
    const rightbarMax = cols.rightbar === 0 ? 0 : clampWidth(rightbarPreference, RIGHTBAR_MIN, viewport * RIGHTBAR_MAX_RATIO)
    const sidebarWidth = drawer
      ? Math.min(layoutInfo.sidebar || SIDEBAR_DEFAULT, Math.max(0, viewport - 48))
      : cols.sidebar
    const template = `${cols.sidebar}px minmax(${cols.rightbar === 0 ? 0 : CENTER_MIN}px, 1fr) minmax(0px, ${rightbarMax}px)`
    return {
      viewport, drawer, drawerOpen, darwin, sidebarCollapsed, centeredSidebar, cols, normal, sidebarWidth, windowsTitlebar, template,
    }
  })
  const transition = createMemo((previous?: { drawer: boolean; collapsed: boolean; instant: boolean }) => {
    const { drawer, sidebarCollapsed: collapsed } = grid()
    if (previous && previous.drawer === drawer && previous.collapsed === collapsed) return previous
    return { drawer, collapsed, instant: !previous || (drawer && collapsed && previous.collapsed) }
  })
  const [dragging, setDragging] = createSignal(false, { ownedWrite: true })
  const toggle = createMemo(() => `${grid().sidebarCollapsed}:${info().rightbarTrack}:${grid().centeredSidebar}`)
  const width = createMemo(() => grid().viewport)
  // Disable transitions in the same render that writes a responsive width. Clearing
  // the marker in a later effect can already have started a grid transition from zero.
  type Motion = { key: string; width: number; animate: boolean }
  const motion = createMemo((previous?: Motion): Motion => {
    const key = toggle()
    const current = width()
    return { key, width: current, animate: previous?.width === current && previous.key !== key }
  })
  const [settled, setSettled] = createSignal<Motion>()
  const animating = () => motion().animate && motion() !== settled()
  createEffect(motion, (current) => {
    if (!current.animate) return
    const settle = () => { setSettled(current) }
    const onEnd = (event: TransitionEvent) => {
      if (event.target === frame && event.propertyName === 'grid-template-columns') settle()
    }
    frame.addEventListener('transitionend', onEnd)
    const timer = setTimeout(settle, 600)
    return () => {
      frame.removeEventListener('transitionend', onEnd)
      clearTimeout(timer)
    }
  })
  let sidebarBase = 0
  let rightbarBase = 0
  const end = () => { setDragging(false) }
  const sidebar = () => renderSlot()('sidebar', {
    collapsed: grid().sidebarCollapsed, width: grid().sidebarWidth,
    drawer: grid().drawer, animating: animating() && !dragging(),
  })
  const rightbar = () => renderSlot()('rightbar', {
    width: grid().normal.rightbar, viewportWidth: width(), canShow: grid().normal.rightbar > 0,
  })
  const sidebarRef = project(sidebar)
  const mainRef = project(() => renderSlot()('main', {}, { entryKey: panel() ?? 'conversation' }))
  const rightbarRef = project(rightbar)
  const bottomRef = project(() => renderSlot()('shell.bottom', {}))
  const overlayRef = project(() => renderSlot()('shell.overlay', {}))
  const leadingRef = project(() => renderSlot()('shell.leading', {}))
  return <div ref={frame} class={css.frame} data-animating={animating() ? 'true' : undefined}
    style={{
      '--dsh-windows-sidebar-width': grid().windowsTitlebar ? `${grid().cols.sidebar}px` : undefined,
      'grid-template-columns': grid().template,
    }}
    data-sidebar-collapsed={grid().sidebarCollapsed ? 'true' : undefined}
    data-sidebar-drawer={grid().drawer ? 'true' : undefined}
    data-sidebar-instant={grid().drawer && grid().sidebarCollapsed && transition().instant ? 'true' : undefined}
    data-rightbar-collapsed={grid().cols.rightbar === 0 ? 'true' : undefined}
    data-rightbar-fullscreen={info().rightbarFullscreen ? 'true' : undefined}
    data-rightbar-instant={info().rightbarInstant ? 'true' : undefined}
    data-dragging={dragging() ? 'true' : undefined}>
    {grid().drawer && <div class={css.drawerMask} data-sidebar-mask aria-hidden="true"
      onClick={() => { if (grid().drawerOpen) props().actions.toggleSidebar() }} />}
    <div class={css.sidebarCol} style={{ width: grid().drawer ? `${grid().sidebarWidth}px` : undefined }}
      inert={grid().drawer && grid().sidebarCollapsed} ref={sidebarRef} />
    <div class={css.centerCol} inert={grid().drawerOpen}>
      <div class={css.mainPanel} data-global-panel={panel() !== null ? 'true' : undefined}
        ref={mainRef} />
    </div>
    <div class={css.rightbarCol} data-rightbar-col inert={grid().drawerOpen}
      ref={rightbarRef} />
    <div class={css.bottomRow} data-shell-bottom inert={grid().drawerOpen}
      ref={bottomRef} />
    <div class={css.overlayLayer} data-shell-overlay ref={overlayRef} />
    {(grid().drawer || grid().darwin && grid().sidebarCollapsed) &&
      <div class={css.leadingSeat} data-shell-leading inert={grid().drawerOpen}
        ref={leadingRef} />}
    {!grid().drawer && !grid().centeredSidebar && !grid().sidebarCollapsed &&
      <DragHandle side="sidebar" left={grid().cols.sidebar}
        onStart={() => { sidebarBase = grid().cols.sidebar; setDragging(true) }}
        onDrag={(dx) => { props().actions.setSidebar(sidebarBase + dx) }} onEnd={end} />}
    {info().rightbarShown && !info().rightbarFullscreen && grid().normal.rightbar > 0 &&
      <DragHandle side="rightbar" left={width() - grid().normal.rightbar}
        onStart={() => { rightbarBase = grid().normal.rightbar; setDragging(true) }}
        onDrag={(dx) => { props().actions.setRightbar(rightbarBase - dx) }} onEnd={end} />}
  </div>
}
