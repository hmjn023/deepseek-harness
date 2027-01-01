// @vitest-environment jsdom
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { flush, onCleanup } from 'solid-js'
import { SlotCore, type PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { mountSolidSlot, rememberView } from '../../src/client/solid-slot.solid.tsx'
import { hostOver } from '../slot-host.ts'

const law = 'List rows follow declared order and filters. Each visible registration owns exactly one live view.'
const steps = ['a', 'b', 'only-a', 'all', 'close', 'open'] as const
type Step = typeof steps[number]
const key = 'spec.solid.rows'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'spec.solid.rows': { kind: 'list'; scope: 'root' }
  }
}

function model(history: Step[]) {
  let open = true
  let a = false
  let b = false
  let filtered = false
  return history.map((step) => {
    if (step === 'a') a = !a
    if (step === 'b') b = !b
    if (step === 'only-a') filtered = true
    if (step === 'all') filtered = false
    if (step === 'open') open = true
    if (step === 'close') open = false
    const rows = open ? (a ? 'a' : '') + (b && !filtered ? 'b' : '') : ''
    return { rows, owners: rows.length, anchors: rows.length }
  })
}

async function drive(history: Step[], observe: (key: string, value: unknown) => void) {
  const core = new SlotCore()
  const host = hostOver(core)
  const release = core.register({ name: 'root', children: { [key]: { kind: 'list', scope: 'root' } } }, (_props: PropsRenderSlots<typeof key>) => null)
  const anchor = document.createElement('div')
  const entries = new Map<string, () => void>()
  let owners = 0
  let only: string | undefined
  const input = () => ({ kind: 'list' as const, owner: {}, only, injected: undefined, moduleName: 'owner' })
  const mount = () => mountSolidSlot(anchor, host, key, input(), () => ({}))
  let outlet: ReturnType<typeof mount> | undefined = mount()
  try {
    for (const [i, step] of history.entries()) {
      if (step === 'a' || step === 'b') {
        const remove = entries.get(step)
        if (remove) {
          remove()
          entries.delete(step)
        } else {
          const component = () => { throw new Error('unexpected compatibility render') }
          rememberView(component, { className: undefined, body: () => {
            owners++
            onCleanup(() => { owners-- })
            return step
          } })
          entries.set(step, core.register({ name: key, id: step, order: step === 'a' ? 0 : 1 }, component))
        }
      }
      if (step === 'only-a' || step === 'all') {
        only = step === 'only-a' ? 'a' : undefined
        outlet?.update(input())
      }
      if (step === 'open') outlet ??= mount()
      if (step === 'close') { outlet?.dispose(); outlet = undefined }
      await Promise.resolve()
      flush()
      observe(String(i), { rows: anchor.textContent, owners, anchors: anchor.querySelectorAll('[data-slot-item]').length })
    }
  } finally {
    outlet?.dispose()
    for (const remove of entries.values()) remove()
    release()
  }
}

oracleProperty<Step[], ReturnType<typeof model>>({
  id: 'solid-slot-list-lifetime',
  owns: ['packages/client/ui-renderer/src/client/solid-slot.solid.tsx', 'packages/client/ui-renderer/src/client/slot-selection.ts'],
  law: { statement: law, authority: 'docs/subsystems/slots.md', limits: 'Root list, two independent registrations and one filter.' },
  histories: {
    arbitrary: fc.array(fc.constantFrom(...steps), { minLength: 1, maxLength: 22 }),
    runs: 64, fixedSeeds: [1349],
    fixed: [{ name: 'change while closed', history: ['b', 'a', 'only-a', 'close', 'a', 'open', 'all', 'close'] }],
  },
  model, driver: drive,
  check: (_, trace, expected) => {
    for (const [i, state] of expected.entries()) {
      const mismatch = differs(String(i), law, trace[i]?.value, state)
      if (mismatch) return mismatch
    }
    return pass
  },
})
