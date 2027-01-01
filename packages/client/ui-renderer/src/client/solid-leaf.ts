import { Component, createElement, createRef } from 'react'
import { createMemo, createSignal, flush, type Accessor } from 'solid-js'
import { render, type JSX } from '@solidjs/web'
import type { SlotComponent, StandardSourceBinding } from '@deepseek-ai/dsh-client-ui-slots/client'
import { rememberView } from './solid-slot.solid.tsx'
import { standardSelectors } from './solid-selector.ts'

interface HostFields {
  __solidSources?: Pick<StandardSourceBinding, 'hooks'>
}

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
        const sources = () => (props() as P & HostFields).__solidSources
        const selectors = standardSelectors(sources)
        const values = createMemo(() => {
          const values = { ...selectors(), ...props() } as P & HostFields
          delete values.__solidSources
          return values
        })
        return body(values)
      }, host)
    }

    override componentDidUpdate(): void {
      this.update?.(this.props)
      flush()
    }

    override componentWillUnmount(): void {
      this.dispose?.()
    }

    override render() {
      return className === null ? null : createElement('div', { className, ref: this.host })
    }
  }
  const component: SlotComponent<P> = props => createElement(Leaf, props)
  rememberView(component, { className, body })
  return component
}
