import { expect, it } from 'vitest'
import type { TrajectoryCellProps } from '../src/client/trajectory-record.ts'
import { TrajectorySearchIndex } from '../src/client/trajectory-search-index.ts'

it('updates the same tool record as output blocks appear and disappear', () => {
  const index = new TrajectorySearchIndex()
  const cell: TrajectoryCellProps = {
    recordId: 'tool-1', index: 1, kind: 'tool', text: 'run', timeSeconds: 0,
    sourceBlocks: [{ type: 'text', content: 'input-only' }],
  }
  const update = (record: TrajectoryCellProps) => index.update([[{
    turn: 1, groups: [{ title: 'Step 1', cells: [record] }],
  }]])

  update(cell)
  expect(index.search('input-only')).toEqual(new Set(['tool-1']))
  expect(index.search('output-only')).toEqual(new Set())
  update({ ...cell, outputBlocks: [{ type: 'text', content: 'output-only' }] })
  expect(index.search('input-only output-only')).toEqual(new Set(['tool-1']))
  update(cell)
  expect(index.search('output-only')).toEqual(new Set())
})
