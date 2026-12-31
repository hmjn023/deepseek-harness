/** Shared filename-to-grammar selection and lazy line highlighter for source views. */
import {
  grammarLoadCount, highlightLines, subscribeGrammarLoaded, supportsHighlighting, type HighlightSpan,
} from './markdown/highlight.ts'

// The single extension table is owned by `@deepseek-ai/dsh-util-code-language`,
// shared with the Host read card; re-export it so Client callers keep importing
// the language selector and the preview registry's suffix list from this package.
export { CODE_HIGHLIGHT_EXTENSIONS, languageForPath } from '@deepseek-ai/dsh-util-code-language'

/** Highlight one source fragment into one token list per line. */
export type CodeHighlighter = (code: string) => HighlightSpan[][] | undefined

export { grammarLoadCount, highlightLines, subscribeGrammarLoaded, supportsHighlighting, type HighlightSpan }
