// Declaration graph A -> B, B -> A and C, C -> C. A second root C may
// already have been expanded before the cycle is encountered.
let fromA = false
let seenA = false
let seenB = false
let seenC = false
let doneA = false
let doneB = false
let doneC = false
let expanded = 0

export function addRootA() {
  if (!fromA) {
    fromA = true
    seenA = true
  }
}

export function addRootC() {
  seenC = true
}

export function expandA() {
  if (seenA && !doneA) {
    seenB = true
    doneA = true
    expanded += 1
  }
}

export function expandB() {
  if (seenB && !doneB) {
    seenA = true
    seenC = true
    doneB = true
    expanded += 1
  }
}

export function expandC() {
  if (seenC && !doneC) {
    seenC = true
    doneC = true
    expanded += 1
  }
}

export const noUnreachableCycle = () => fromA || (!seenA && !seenB)
export const expandOnce = () => expanded <= 3
export const noMissingTypes = () => !fromA || seenA !== doneA || seenB !== doneB || seenC !== doneC || (doneA && doneB && doneC)
