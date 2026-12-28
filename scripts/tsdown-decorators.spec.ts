/** Workspace and standalone decorator transforms agree on JavaScript and source maps. */
import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { decoratorPlugin } from '../packages/typert/generator/src/tsdown-plugin.ts'
import { nativeDecorators } from './tsdown-decorators.ts'

it.each([
  ['/fixture/example.ts?raw', '@sealed\nexport class Example { field = "🧪" }\n'],
  ['/fixture/view.tsx', '@sealed\nexport class View { render() { return <div /> } }\n'],
])('matches standalone decorator output for %s', (id, source) => {
  const expected = decoratorPlugin().transform.handler(source, id)
  expect(expected?.map).toBeDefined()
  using decorators = nativeDecorators()
  expect(decoratorPlugin(decorators).transform.handler(source, id)).toEqual(expected)
})

it('opens tsrs on the first decorated module and releases it between scans', () => {
  const script = `
    import { registerHooks } from 'node:module'
    import assert from 'node:assert/strict'
    const block = registerHooks({
      resolve(id, context, next) {
        if (id === 'tsrs/sync') throw new Error('Unexpected SDK import')
        return next(id, context)
      },
    })
    const { nativeDecorators } = await import('./scripts/tsdown-decorators.ts')
    const { decoratorPlugin } = await import('./packages/typert/generator/src/tsdown-plugin.ts')
    using decorators = nativeDecorators()
    const transform = decoratorPlugin(decorators).transform.handler
    assert.equal(transform('class Plain {}', 'plain.ts'), undefined)
    assert.throws(() => transform('@sealed\\nclass Example {}', 'example.ts'), /Unexpected SDK import/)
    block.deregister()
    const { channel } = await import('node:diagnostics_channel')
    let starts = 0
    channel('child_process').subscribe(() => { starts++ })
    const source = '@sealed\\nclass Example {}'
    const first = transform(source, 'example.ts')
    transform(source, 'other.ts')
    assert.equal(starts, 1)
    decorators.close()
    decorators.close()
    assert.deepEqual(transform(source, 'example.ts'), first)
    decorators.close()
    assert.equal(starts, 2)
  `
  execFileSync(process.execPath, ['--import', 'tsx/esm', '--input-type=module', '-e', script], {
    cwd: new URL('../', import.meta.url), timeout: 15_000,
  })
}, 20_000)
