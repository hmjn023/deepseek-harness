/** React interop at the card boundary. Solid owns all interactive descendants. */
import { Component, createRef } from 'react'
import { createSignal, type Accessor } from 'solid-js'
import { render, type JSX } from '@solidjs/web'
import clsx from 'clsx'
import card from './CodeCard.module.css'

/** Create a stable component once per legacy export, retaining the original card element. */
export function codeCardHost<P extends { className?: string | undefined }>(
  marker: 'data-read' | 'data-diff', block: string | undefined,
  view: (props: Accessor<P>, host: HTMLDivElement) => JSX.Element,
) {
  class Host extends Component<P> {
    private readonly host = createRef<HTMLDivElement>()
    private update!: (props: P) => void
    private dispose!: () => void

    override componentDidMount(): void {
      const host = this.host.current
      if (host === null) throw new Error('Solid card mounted without its host')
      this.dispose = render(() => {
        const [props, setProps] = createSignal(() => this.props)
        this.update = (next) => { setProps(() => next) }
        return view(props, host)
      }, host)
    }

    override componentDidUpdate(): void {
      this.update(this.props)
    }

    override componentWillUnmount(): void {
      this.dispose()
    }

    override render() {
      return <div ref={this.host} className={clsx(card.card, block, this.props.className)} {...{ [marker]: '' }} />
    }
  }
  return (props: P) => <Host {...props} />
}
