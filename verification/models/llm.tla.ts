// One historical route, one fixed target and a reserved route owned by a
// different adapter. Model a prepared replacement before its atomic commit.
// A dispatch can observe either side of the commit but never a staged claim.
let shared = false
let pending = false
let candidate = false
let conflict = false
let dispatched = false
let ownerAtDispatch = false
let replay = false
let releases = 0

export function prepareAttach() {
  if (!pending) {
    pending = true
    candidate = true
    conflict = false
  }
}

export function prepareDetach() {
  if (!pending) {
    pending = true
    candidate = false
    conflict = false
  }
}

export function prepareConflict() {
  if (!pending) {
    pending = true
    candidate = true
    conflict = true
  }
}

export function settle() {
  if (pending) {
    if (!conflict) shared = candidate
    pending = false
  }
}

export function dispatch() {
  if (!dispatched) {
    dispatched = true
    ownerAtDispatch = shared
    if (shared) {
      replay = true
      releases += 1
    }
  }
}

export const isolated = () => !replay || ownerAtDispatch
export const preserved = () => !ownerAtDispatch || replay
export const singleUse = () => releases <= 1
export const committedOnly = () => pending || conflict || shared === candidate
