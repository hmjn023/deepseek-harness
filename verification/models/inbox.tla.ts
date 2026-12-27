// Follow one fresh message through successive turns. A returned claim can
// coexist with its queue entry until turn/end. Fork follows the child only.
let queued = 1
let pending = false
let interrupted = false
let started = false
let canceled = false
let excluded = false

export function claim() {
  if (queued === 1 && !pending && !interrupted) {
    queued = 0
    pending = true
  }
}

export function returnBeforeEnd() {
  if (pending && queued === 0) queued = 1
}

export function startStep() {
  if (pending && queued === 0) {
    pending = false
    started = true
  }
}

export function closeReturnedTurn() {
  if (pending && queued === 1) pending = false
}

export function interrupt() {
  if (pending) {
    pending = false
    interrupted = true
  }
}

export function restore() {
  if (interrupted && queued === 0) queued += 1
}

export function resumeTurn() {
  if (interrupted && queued === 1) {
    interrupted = false
    queued = 0
    pending = true
  }
}

// Stop with clear, followed by successful turn closure.
export function discard() {
  if (pending || queued === 1) {
    queued = 0
    pending = false
    interrupted = false
    canceled = true
  }
}

export function forkChild() {
  if (pending || interrupted) {
    excluded = queued === 0
    pending = false
    interrupted = false
  }
}

export const uniqueQueueEntry = () => queued >= 0 && queued <= 1
export const singleClaim = () => !(pending && interrupted)
export const noResurrection = () => !(started || canceled || excluded) || (queued === 0 && !pending && !interrupted)
export const accountedFor = () => queued === 1 || pending || interrupted || started || canceled || excluded
