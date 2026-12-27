// One source reconnects at most once. A generation receives up to four
// records, including explicitly dropped slots. A gap requests a snapshot.
let generation = 1
let expected = 1
let delivered = 0
let dropped = 0
let resnapshot = false
let pendingGeneration = 0
let first = 0
let acknowledged = 0

export function sendNext() {
  if (pendingGeneration === 0 && expected <= 4) {
    pendingGeneration = generation
    first = expected
  }
}

export function sendAfterGap() {
  if (pendingGeneration === 0 && expected <= 3) {
    pendingGeneration = generation
    first = expected + 1
  }
}

export function receive() {
  if (pendingGeneration === generation) {
    if (first === expected) {
      delivered += 1
      expected += 1
      acknowledged = expected
      resnapshot = false
    } else {
      resnapshot = true
    }
    pendingGeneration = 0
  }
}

export function receiveWithDeclaredDrop() {
  if (pendingGeneration === generation && first === expected + 1) {
    dropped += 1
    delivered += 1
    expected = first + 1
    acknowledged = expected
    resnapshot = false
    pendingGeneration = 0
  }
}

export function reconnect() {
  if (generation === 1) {
    generation = 2
    delivered = 0
    dropped = 0
    expected = 1
    acknowledged = 0
    resnapshot = false
  }
}

export function rejectOldGeneration() {
  if (pendingGeneration === 1 && generation === 2) pendingGeneration = 0
}

export const accountedFor = () => expected === delivered + dropped + 1
export const bounded = () => expected >= 1 && expected <= 5
export const ackIsCurrent = () => acknowledged === 0 || acknowledged === expected
export const oldFrameCannotAdvance = () => pendingGeneration !== 1 || generation !== 2 || expected === 1
export const gapNotDelivered = () => !resnapshot || expected < first || pendingGeneration !== 0
