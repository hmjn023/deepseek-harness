import { differs, oracleProperty, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  deepEqualJson, deepFreeze, isJsonValue, readBrowserModel, readBrowserUserAgent, snapshotJsonValue,
} from '../../src/index.ts'

const law = 'A snapshot duplicates shared children as JSON does. Later writes to a copy or the source are isolated.'

type Writes = [initial: number, left: number, next: number]

function model([initial, left, next]: Writes) {
  const child = { value: initial }
  const pair = { left: child, right: [child] }
  const copy = JSON.parse(JSON.stringify(pair)) as typeof pair
  copy.left.value = left
  return { copy, source: next, valid: true, equalBefore: true, equalAfter: initial === left && initial === next }
}

it('validates nested arrays without modifying the source and detaches empty containers', () => {
  const source = Object.freeze([Object.freeze([]), Object.freeze({})])
  expect(isJsonValue(source)).toBe(true)
  const copy = snapshotJsonValue(source)
  expect(copy).toStrictEqual([[], {}])
  expect(copy?.[0]).not.toBe(source[0])
  expect(copy?.[1]).not.toBe(source[1])
})

oracleProperty<Writes, ReturnType<typeof model>>({
  id: 'values-json-detach',
  owns: ['packages/util/values/src/index.ts'],
  law: {
    statement: law,
    authority: 'packages/util/values/README.md#validate-or-snapshot-json-data',
    limits: 'Two paths to one record, one detached write and one source write with integer values.',
  },
  histories: {
    arbitrary: fc.tuple(fc.integer(), fc.integer(), fc.integer()),
    runs: 48,
    fixedSeeds: [1701],
    fixed: [
      { name: 'shared source, distinct writes', history: [1, 2, 3] },
      { name: 'unchanged values remain equal', history: [0, 0, 0] },
    ],
  },
  model,
  driver([initial, left, next], observe) {
    const child = { value: initial }
    const source = { left: child, right: [child] }
    const valid = isJsonValue(source)
    const copy = snapshotJsonValue(source)
    if (!copy) throw new Error('Valid shared record rejected')
    const equalBefore = deepEqualJson(copy, source)
    copy.left.value = left
    deepFreeze(copy)
    child.value = next
    observe('writes', { copy, source: child.value, valid, equalBefore, equalAfter: deepEqualJson(copy, source) })
  },
  check: (_, trace, expected) => differs('writes', law, trace[0]?.value, expected) ?? pass,
})

it('rejects numbers and properties that would be silently changed by a JSON round trip', () => {
  const cycle: { self?: object } = {}
  cycle.self = cycle
  for (const input of [
    -0, NaN, Infinity, -Infinity, { nested: [undefined] }, new Array(1), cycle,
    { visible: 1, [Symbol('hidden')]: 2 }, Object.defineProperty({ visible: 1 }, 'hidden', { value: 2 }),
  ]) {
    expect(isJsonValue(input)).toBe(false)
    expect(snapshotJsonValue(input)).toBeUndefined()
  }
  expect(snapshotJsonValue({})).toStrictEqual({})
})

it('freezes a cyclic graph in place and keeps the cancellation signal live', () => {
  const controller = new AbortController()
  const graph = { signal: controller.signal, children: [] as object[] }
  graph.children.push(graph, { value: true })
  expect(deepFreeze(graph)).toBe(graph)
  expect(Object.isFrozen(graph)).toBe(true)
  expect(Object.isFrozen(graph.children)).toBe(true)
  expect(Object.isFrozen(graph.children[1])).toBe(true)
  expect(Object.isFrozen(graph.signal)).toBe(false)
  controller.abort()
  expect(graph.signal.aborted).toBe(true)
})

it('uses explicit browser tokens ahead of compatibility tokens and preserves disclosed versions', () => {
  expect(readBrowserUserAgent('Chrome/124.0.0.0 Safari/537.36 OPR/108.1')).toStrictEqual({
    browserName: 'Opera', browserVersion: '108.1',
  })
  expect(readBrowserUserAgent('(Windows NT 6.3) Chrome/124.0.0.0 Safari/537.36')).toStrictEqual({
    browserName: 'Chrome', browserVersion: '124', platform: 'Windows', formFactor: 'desktop', osVersion: '8.1',
  })
  expect(readBrowserUserAgent('(Macintosh; Intel Mac OS X 13_5_2) Version/16.5.2 Safari/605.1')).toStrictEqual({
    browserName: 'Safari', browserVersion: '16.5.2', platform: 'macOS', formFactor: 'desktop', osVersion: '13.5.2',
  })
})

it('extracts explicit Android models while ignoring build identifiers and reduced UA placeholders', () => {
  expect(readBrowserModel(' Build/UP1A ')).toBeUndefined()
  expect(readBrowserUserAgent('(Linux; Android 14; en-US; SM-S918B Build/UP1A) Chrome/120.0.0.0 Mobile SamsungBrowser/23.0')).toStrictEqual({
    platform: 'Android', osVersion: '14', formFactor: 'mobile', model: 'SM-S918B',
    browserName: 'Samsung Internet', browserVersion: '23.0',
  })
  expect(readBrowserUserAgent('(Linux; Android 10; K) Mobile')).toStrictEqual({ platform: 'Android', formFactor: 'mobile' })
})
