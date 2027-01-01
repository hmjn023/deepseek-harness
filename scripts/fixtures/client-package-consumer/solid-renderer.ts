/** A renderer can use Solid child values without importing the mixed browser renderer. */
import type { JSX } from '@solidjs/web'
import type { PropsRenderSlots, SlotComponent, SlotNode } from '@deepseek-ai/dsh-client-ui-slots'
import type { Equal, Expect } from './assert.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotRenderTypes {
    node: JSX.Element
  }
  interface SlotMap {
    'consumer.solid': { kind: 'single'; scope: 'root' }
  }
}

export type Child = Expect<Equal<SlotNode, JSX.Element>>
export type Result = Expect<Equal<ReturnType<SlotComponent<object>>, JSX.Element>>
declare const parent: PropsRenderSlots<'consumer.solid'>
export const outlet: JSX.Element = parent.renderSlot('consumer.solid', {})
export const component: SlotComponent<{ label: string }> = ({ label }) => document.createTextNode(label)
// @ts-expect-error -- the Solid renderer does not accept symbols as children
export const invalid: SlotComponent<object> = () => Symbol('invalid')
