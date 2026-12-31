/** @jsxImportSource @solidjs/web */
import type { Accessor } from 'solid-js'

/** A compiled Solid view inside an otherwise React JSX test project. */
export function probe(text: Accessor<string>) {
  return <span>{text()}</span>
}
