/**
 * Definition component of the `directory.browser.native` Factory
 * (package-internal; the `./client` surface exposes only the Loader exports).
 * Same-package tests exercise it directly through this module.
 */
import { createEffect, createMemo, onCleanup, untrack, type Accessor } from 'solid-js'
// Type-only: the owner contract of the directory-flow holes.
import type { DirectoryFlowOwnerProps } from '@deepseek-ai/dsh-client-ui-workspace/client'

/** Injected face: the native chooser call the flow drives (bound in apply's closure). */
export interface NativeFlowInjected {
  /** Open the local desktop or Host single-directory chooser. */
  pick: () => Promise<string | null>
}

/** The definition reads only its input props (owner conversation) and injected face. */
export type NativeDirectoryFlowProps = DirectoryFlowOwnerProps & NativeFlowInjected

/**
 * Launch a single chooser for each rising open edge. A busy-state update or pick
 * replacement never reopens the chooser. Resolve against the latest owner callbacks.
 * @param props - live owner state, callbacks and injected native chooser.
 * @returns no DOM because the chooser is hosted outside the page.
 */
export function NativeDirectoryFlow(props: Accessor<NativeDirectoryFlowProps>): null {
  let alive = true
  onCleanup(() => { alive = false })
  const opened = createMemo(() => props().open)
  createEffect(opened, (open) => {
    if (!open) return
    untrack(props).pick().then(
      (path) => {
        if (!alive) return
        if (path === null) props().onCancel(); else props().onPicked(path)
      },
      (reason: unknown) => {
        if (alive) props().onError(reason instanceof Error ? reason.message : String(reason))
      },
    )
  })
  return null
}
