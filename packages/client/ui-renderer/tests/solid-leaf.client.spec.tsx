// @vitest-environment jsdom
import { StrictMode } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { flush } from 'solid-js'
import { afterEach, expect, it } from 'vitest'
import { solidLeaf } from '../src/client/solid-leaf.ts'
import { bindSolidSelector } from '../src/client/solid-selector.ts'

afterEach(cleanup)

it('retains only one subscription through a strict remount and releases it on close', () => {
  let active = 0
  const select = bindSolidSelector(() => ({
    getSnapshot: () => true,
    subscribe() {
      active++
      return () => { active-- }
    },
  }))
  const Row = solidLeaf(undefined, () => {
    const checked = select(value => value)
    const button = document.createElement('button')
    button.setAttribute('aria-pressed', String(checked()))
    return button
  })
  const row = render(<StrictMode><Row /></StrictMode>)
  flush()
  expect(active).toBe(1)
  expect(screen.getAllByRole('button')).toHaveLength(1)
  row.unmount()
  expect(active).toBe(0)
})
