import { codeCardHost } from './CodeCardHost.tsx'
import { diffContents, type DiffBlockProps } from './DiffBlock.solid.tsx'
import css from './DiffBlock.module.css'

export { DEFAULT_DIFF_MAX_LINES, diffTotals } from './DiffBlock.solid.tsx'
export type { DiffBlockProps, DiffBlockLabels, DiffHunk } from './DiffBlock.solid.tsx'

const DiffHost = codeCardHost('data-diff', css.block, diffContents)

/** Render no card for an empty diff. */
export function DiffBlock(props: DiffBlockProps) {
  return props.diffs.length === 0 ? null : <DiffHost {...props} />
}
