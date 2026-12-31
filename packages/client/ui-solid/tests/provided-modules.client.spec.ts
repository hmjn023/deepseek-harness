// @vitest-environment jsdom
import { expect, it } from 'vitest'
import * as core from 'solid-js'
import * as dom from '@solidjs/web'
import { apply as host } from '../src/index.ts'
import { apply as client } from '../src/client/index.ts'
import solid from '../src/client/solid.ts'
import web from '../src/client/web.ts'
import { probe } from './probe.solid.tsx'

it('shares the signal graph between the provided core and DOM renderer', () => {
  expect(host).not.toThrow()
  expect(client).not.toThrow()
  expect(solid.createSignal).toBe(core.createSignal)
  expect(web.render).toBe(dom.render)
  const root = document.createElement('div')
  const [text, setText] = solid.createSignal('before')
  const dispose = web.render(() => probe(text), root)
  try {
    expect(root.textContent).toBe('before')
    setText('after')
    solid.flush()
    expect(root.textContent).toBe('after')
  } finally {
    dispose()
  }
})
