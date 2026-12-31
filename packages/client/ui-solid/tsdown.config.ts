import { clientBundle } from '../tsdown.client.ts'

export default clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  provides: {
    'solid-js': 'src/client/solid.ts',
    '@solidjs/web': 'src/client/web.ts',
  },
})
