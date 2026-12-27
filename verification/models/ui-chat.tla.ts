// Follow a parent with at most two child calls and one window reset.
let started = 0
let running = 0
let done = 0
let cached = 0
let valid = true
let reset = false

export function start() {
  if (started < 2) {
    started += 1
    running += 1
    valid = false
  }
}

export function settle() {
  if (running > 0) {
    running -= 1
    done += 1
    valid = false
  }
}

export function replayWindow() {
  if (!reset) {
    started = 0
    running = 0
    done = 0
    reset = true
    valid = false
  }
}

export function project() {
  if (!valid) {
    cached = done
    valid = true
  }
}

export const childrenAccounted = () => started === running + done
export const settledOnce = () => running >= 0 && done <= started
export const noStaleProjection = () => !valid || cached === done
