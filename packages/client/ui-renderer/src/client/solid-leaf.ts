import { Component, createElement, createRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { createEffect, createMemo, createSignal, flush, untrack, type Accessor } from 'solid-js'
import { render, type JSX } from '@solidjs/web'
import type { SlotComponent, StandardSourceBinding } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SolidSelector } from './solid-selector.ts'
import { rememberView, rememberComposite } from './solid-slot.solid.tsx'
import { standardSelectors } from './solid-selector.ts'

type FactoryController = (input: Accessor<object>, occurrence: object) => Accessor<object>

interface HostFields {
  __solidFactory?: FactoryController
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
  const component = createBridge(className, body)
  rememberView(component, { className, body })
  return component
}

/**
 * Register inline content without placing a block-level element inside text.
 * @param body - reactive inline content.
 * @returns a registration for an inline outlet.
 */
export function solidInline<P extends object>(body: (props: Accessor<P>) => JSX.Element): SlotComponent<P> {
  const component = createBridge(null, body, false, true)
  rememberView(component, { className: null, body })
  return component
}

/** Projection into a child outlet. Its position and lifetime belong to the Solid owner. */
export type SolidProjection = (read: Accessor<ReactNode>) => (node: HTMLElement) => () => void

/** Bind the snapshot selectors used by a Solid view to the same sources as its Slot. */
export type SolidSelectors<P> = {
  [K in keyof P as K extends `use${infer Name}` ? `select${Name}` : never]:
  P[K] extends (selector: (state: infer S) => unknown, ...args: never[]) => unknown ? SolidSelector<S> : never
}

/**
 * Adapt a Solid component with nested outlets to a Slot or Factory registration.
 * @param body - persistent view and its child outlet binder.
 * @returns a registration preserving the declaring renderer's provider chain.
 */
export function solidComponent<P extends object>(
  body: (props: Accessor<P & SolidSelectors<P>>, project: SolidProjection) => JSX.Element,
): SlotComponent<P> {
  const component = createBridge<P>(null, (props, project) => body(props as Accessor<P & SolidSelectors<P>>, project), true)
  rememberComposite(component, body)
  return component
}

function createBridge<P extends object>(
  className: string | undefined | null,
  body: (props: Accessor<P>, project: SolidProjection) => JSX.Element,
  composite = false,
  inline = false,
): SlotComponent<P> {
  class Leaf extends Component<P> {
    private readonly host = createRef<HTMLElement>()
    private update?: (props: P) => void
    private dispose?: () => void

    private readonly occurrence = {}
    private readonly outlets = new Map<string, ReactNode>()
    private closing = false
    private readonly project = createProjection(this.outlets, () => {
      if (!this.closing) this.forceUpdate()
    })

    override componentDidMount(): void {
      this.closing = false
      const host = !inline && !composite && className === null ? document.createDocumentFragment() : this.host.current
      if (host === null) throw new Error('Solid leaf mounted without its host')
      this.dispose = render(() => {
        const [props, setProps] = createSignal(() => this.props)
        this.update = (next) => { setProps(() => next) }
        const factory = (untrack(props) as P & HostFields).__solidFactory
        const resolved = factory ? factory(props, this.occurrence) : props
        const sources = () => (resolved() as HostFields).__solidSources
        const selectors = standardSelectors(sources)
        const values = createMemo(() => {
          const values = { ...selectors(), ...resolved() } as P & HostFields
          delete values.__solidSources
          return values
        })
        return body(values, this.project)
      }, host)
    }

    override componentDidUpdate(previous: P): void {
      if (this.props === previous) return
      this.update?.(this.props)
      flush()
    }

    override componentWillUnmount(): void {
      this.closing = true
      this.dispose?.()
    }

    override render() {
      if (inline) return createElement('span', { ref: this.host, style: { display: 'contents' } })
      if (composite) return createElement('div', { ref: this.host, style: { display: 'contents' } }, ...this.outlets.values())
      return className === null ? null : createElement('div', { className, ref: this.host })
    }
  }
  return props => createElement(Leaf, props)
}

/**
 * Bind projected children to their actual DOM positions under the declaring provider tree.
 * @param outlets - mounted children by stable identifier.
 * @param commit - notify the compatibility renderer of a changed child.
 * @returns the binder used in the owning Solid component.
 */
export function createProjection(outlets: Map<string, ReactNode>, commit: () => void): SolidProjection {
  let nextId = 0
  return (read) => {
    const id = String(nextId++)
    const [target, setTarget] = createSignal<HTMLElement | undefined>(undefined, { ownedWrite: true })
    createEffect(() => {
      const node = target()
      return node && createPortal(read(), node, id)
    }, (portal) => {
      if (!portal) return
      outlets.set(id, portal)
      commit()
    })
    return (node) => {
      setTarget(node)
      return () => {
        setTarget(undefined)
        if (outlets.delete(id)) commit()
      }
    }
  }
}
