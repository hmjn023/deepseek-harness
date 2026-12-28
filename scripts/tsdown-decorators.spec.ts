/** Workspace and standalone decorator transforms agree on JavaScript and source maps. */
import { expect, it } from 'vitest'
import { decoratorPlugin } from '../packages/typert/generator/src/tsdown-plugin.ts'
import { nativeDecorators } from './tsdown-decorators.ts'

it.each([
  ['/fixture/example.ts?raw', '@sealed\nexport class Example { field = "🧪" }\n'],
  ['/fixture/view.tsx', '@sealed\nexport class View { render() { return <div /> } }\n'],
])('matches standalone decorator output for %s', (id, source) => {
  const expected = decoratorPlugin().transform.handler(source, id)
  expect(expected?.map).toBeDefined()
  expect(decoratorPlugin(nativeDecorators).transform.handler(source, id)).toEqual(expected)
})
