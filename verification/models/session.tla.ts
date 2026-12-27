// One writer, at most three durable events. A row stores a folded event count
// and its inclusive cursor. Invalid rows carry a distinguishable stale value.
let durable = 0
let cursor = -1
let value = 0
let compatible = true
let replaying = false
let next = 0
let folded = 0

export function appendEvent() {
  if (!replaying && durable < 3) durable += 1
}

export function checkpoint() {
  if (!replaying) {
    cursor = durable - 1
    value = durable
    compatible = true
  }
}

export function obsoleteRow() {
  if (!replaying) {
    compatible = false
    value = 9
  }
}

export function futureRow() {
  if (!replaying) {
    compatible = true
    cursor = 3
    value = 4
  }
}

export function reopen() {
  if (!replaying) {
    replaying = true
    if (compatible && cursor < durable) {
      next = cursor + 1
      folded = value
    } else {
      next = 0
      folded = 0
    }
  }
}

export function replayOne() {
  if (replaying && next < durable) {
    next += 1
    folded += 1
  }
}

export function closeReader() {
  if (replaying && next === durable) replaying = false
}

export const withinLog = () => !replaying || (next >= 0 && next <= durable)
export const noSkippedOrRepeatedEvent = () => !replaying || folded === next
export const matchesFullReplay = () => !replaying || next !== durable || folded === durable
