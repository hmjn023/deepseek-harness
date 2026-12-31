/** @jsxImportSource @solidjs/web */
import { ICON_ARTWORK, iconSymbolId, type IconGlyph, type IconWeight } from './icon-artwork.ts'
import type { IconProps } from './icon-props.ts'

/** Render a themed sprite glyph with the original artwork's aspect ratio. */
export function SolidIcon(props: IconProps & { glyph: IconGlyph; weight?: IconWeight }) {
  const id = () => iconSymbolId(props.glyph, props.weight ?? 'regular')
  const artwork = (): { size: number; aspect?: readonly [number, number] } => ICON_ARTWORK[props.glyph]
  const height = () => props.size ?? artwork().size
  const width = () => {
    const [w, h] = artwork().aspect ?? [1, 1]
    return height() * w / h
  }
  return <svg width={width()} height={height()} class={props.className} data-icon={id()} aria-hidden="true">
    <use href={`#${id()}`} />
  </svg>
}
