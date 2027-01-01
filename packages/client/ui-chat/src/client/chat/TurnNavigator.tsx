/** The legacy transcript retains the absolute-positioned rail slot and its imperative handle. */
import { forwardRef, memo, useImperativeHandle, useRef } from 'react'
import { solidDivHost } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TurnRail, type TurnNavigatorHandle, type TurnNavigatorProps } from './TurnRail.solid.tsx'
import css from './TurnNavigator.module.css'

export type { TurnNavigatorHandle } from './TurnRail.solid.tsx'

const Rail = solidDivHost(() => ({ className: css.slot }), TurnRail)

/** Render a fixed-pitch rail when the transcript contains multiple Turns. */
export const TurnNavigator = memo(forwardRef<TurnNavigatorHandle, TurnNavigatorProps>(function TurnNavigator(props, ref) {
  const controls = useRef<TurnNavigatorHandle | null>(null)
  useImperativeHandle(ref, () => ({
    activateTurn(turn) {
      if (controls.current) controls.current.activateTurn(turn)
      else if (props.items[0]?.turn === turn) props.onNavigate(props.items[0])
    },
    scrollToTurn(turn) { controls.current?.scrollToTurn(turn) },
  }), [props.items, props.onNavigate])
  return props.items.length < 2 ? null : <Rail {...props} controls={controls} />
}))
