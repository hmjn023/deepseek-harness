// Two parallel-safe calls may settle out of order. Abort seals the started
// prefix. Once that prefix drains, skipped calls receive synthetic results.
let started = 0
let firstDone = false
let secondDone = false
let committed = 0
let abortCut = -1
let skipped = 0

export function start() {
  if (abortCut === -1 && started < 2) started += 1
}

export function cancel() {
  if (abortCut === -1) abortCut = started
}

export function settleFirst() {
  if (started >= 1) firstDone = true
}

export function settleSecond() {
  if (started === 2) secondDone = true
}

export function commitNext() {
  if ((committed === 0 && firstDone) || (committed === 1 && secondDone)) committed += 1
}

export function fillSkipped() {
  if (abortCut >= 0 && committed === started && committed + skipped < 2) skipped += 1
}

export const noStartAfterAbort = () => abortCut === -1 || started === abortCut
export const ordered = () => committed === 0 || (firstDone && (committed < 2 || secondDone))
export const drainedBeforeSkip = () => skipped === 0 || (abortCut >= 0 && committed === abortCut)
export const noDuplicateResults = () => committed <= started && started + skipped <= 2
