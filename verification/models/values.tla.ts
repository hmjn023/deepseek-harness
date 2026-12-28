// Two paths share one mutable source child. A JSON snapshot expands both
// paths independently. Track binary values and at most one write per side.
let source = 0
let captured = -1
let left = -1
let right = -1
let sourceEdited = false
let leftEdited = false
let publishedLeft = -1

export function writeSource() {
  if (!sourceEdited) {
    source = 1 - source
    sourceEdited = true
  }
}

export function snapshot() {
  if (captured === -1) {
    captured = source
    left = source
    right = source
  }
}

export function writeLeft() {
  if (captured !== -1 && publishedLeft === -1 && !leftEdited) {
    left = 1 - left
    leftEdited = true
  }
}

export function freezeCopy() {
  if (captured !== -1 && publishedLeft === -1) publishedLeft = left
}

export const detachedSource = () => (source === 1) === sourceEdited
export const siblingIsolated = () => right === captured
export const leftOnlyChangesByWrite = () => leftEdited ? left === 1 - captured : left === captured
export const frozenCopyIsStable = () => publishedLeft === -1 || left === publishedLeft
