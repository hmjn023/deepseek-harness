// Reader accepts at most four numbered updates. An outstanding read wakes on
// publication, but later updates may replace that frame before the read resumes.
let published = 0
let pending = 0
let delivered = 0
let lastRead = 0
let superseded = 0
let waiting = false
let ended = false
let finalRead = 0

export function publish() {
  if (!ended && published < 4) {
    if (pending > 0) superseded += 1
    published += 1
    pending = published
  }
}

export function read() {
  if (!ended && !waiting) waiting = true
}

export function resume() {
  if (waiting && pending > 0 && !ended) {
    lastRead = pending
    pending = 0
    delivered += 1
    waiting = false
  }
}

export function abort() {
  if (!ended) {
    finalRead = delivered
    ended = true
    waiting = false
    if (pending > 0) superseded += 1
    pending = 0
  }
}

export const newestOnly = () => pending === 0 || (pending === published && pending > lastRead)
export const accounted = () => pending === 0 ? delivered + superseded === published : delivered + superseded + 1 === published
export const completedLatest = () => ended || pending > 0 || lastRead === published
export const closed = () => !ended || (!waiting && pending === 0 && delivered === finalRead)
