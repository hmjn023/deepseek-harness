import { codeCardHost } from './CodeCardHost.tsx'
import { readContents } from './ReadBlock.solid.tsx'
import css from './ReadBlock.module.css'

export { DEFAULT_READ_MAX_LINES } from './ReadBlock.solid.tsx'
export type { ReadBlockProps, ReadBlockLabels, ReadBlockLine } from './ReadBlock.solid.tsx'

/** File contents and line numbers inside the legacy card boundary. */
export const ReadBlock = codeCardHost('data-read', css.block, readContents)
