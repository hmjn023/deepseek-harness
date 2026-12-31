/** A direct Solid mount for component and model-based tests. */
import { createSignal, flush, type Accessor } from 'solid-js'
import { render, type JSX } from '@solidjs/web'
export { bindSolidSelector } from '@deepseek-ai/dsh-client-ui-renderer/src/client/solid-selector.ts'

/** One test-owned mount, including its portaled descendants. */
export interface SolidMount<P> {
  container: HTMLElement
  rerender(next: P): void
  unmount: () => void
}

/**
 * Mount the view once, forward prop changes through a signal and dispose its owner on cleanup.
 * @param view - view receiving a live accessor.
 * @param initial - initial props.
 * @returns the container and its update and cleanup operations.
 */
export function renderSolid<P extends object>(view: (props: Accessor<P>) => JSX.Element, initial: P): SolidMount<P> {
  const container = document.body.appendChild(document.createElement('div'))
  let update: (next: P) => void
  const dispose = render(() => {
    const [props, setProps] = createSignal(() => initial)
    update = (next) => { setProps(() => next) }
    return view(props)
  }, container)
  flush()
  let active = true
  return {
    container,
    rerender(next) {
      if (!active) throw new Error('Cannot update a disposed Solid mount')
      update(next)
      flush()
    },
    unmount() {
      if (!active) return
      active = false
      try {
        dispose()
      } finally {
        container.remove()
      }
    },
  }
}
