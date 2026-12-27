// One message can be claimed by a step and returned to the queue.
// A next-turn edit must not change the ownership of the steering slot.
let queued = false
let claimed = false
let steering = false
let turnQueued = false

export function enqueue() {
  if (!queued && !claimed) queued = true
}

export function claim() {
  if (queued) {
    queued = false
    claimed = true
    steering = true
  }
}

export function cancel() {
  if (queued) queued = false
}

export function returnClaim() {
  if (claimed) {
    claimed = false
    queued = true
    steering = false
  }
}

export function editOtherTarget() {
  turnQueued = !turnQueued
}

export const singleOwner = () => !claimed || !queued
export const noStaleSteering = () => !steering || claimed
export const noLostClaim = () => !claimed || steering
