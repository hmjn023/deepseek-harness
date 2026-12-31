import { Component, createElement, createRef } from 'react'
import { createSignal, type Accessor } from 'solid-js'
import { render, type JSX } from '@solidjs/web'
import type { SlotComponent } from '@deepseek-ai/dsh-client-ui-slots/client'

/**
 * Mount Solid inside a leaf Slot's existing div. React owns the div and its lifetime, Solid
 * owns its children. Forward committed props (including locale changes) without losing focus.
 * @param className - CSS Module class for the leaf's root. A portal-only leaf passes null and leaves no DOM placeholder.
 * @param body - Solid view reading committed props, with no React children or contexts.
 * @returns a stable component for the lifetime of the registration.
 */
export function solidLeaf<P extends object>(
  className: string | undefined | null, body: (props: Accessor<P>) => JSX.Element,
): SlotComponent<P> {
  class Leaf extends Component<P> {
    private readonly host = createRef<HTMLDivElement>()
    private update?: (props: P) => void
    private dispose?: () => void

    override componentDidMount(): void {
      const host = className === null ? document.createDocumentFragment() : this.host.current
      if (host === null) throw new Error('Solid leaf mounted without its host')
      this.dispose = render(() => {
        const [props, setProps] = createSignal(() => this.props)
        this.update = (next) => { setProps(() => next) }
        return body(props)
      }, host)
    }

    override componentDidUpdate(): void {
      this.update?.(this.props)
    }

    override componentWillUnmount(): void {
      this.dispose?.()
    }

    override render() {
      return className === null ? null : createElement('div', { className, ref: this.host })
    }
  }
  return props => createElement(Leaf, props)
}
