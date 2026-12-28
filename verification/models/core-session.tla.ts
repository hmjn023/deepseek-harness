// Follow a branch across successive forks. A borrowed prefix can contain an
// ancestor's marker. The new fork still needs its own marker at the new cut.
let length = 0
let cut = 0
let lastMarker = -1
let seeded = false
let ready = true
let localEvents = 0

export function appendLocal() {
  if (ready && length < 5) {
    length += 1
    localEvents += 1
  }
}

export function forkFromTip() {
  if (ready && length < 5) {
    cut = length
    localEvents = 0
    seeded = true
    ready = false
  }
}

export function sealInheritedPrefix() {
  if (!ready && lastMarker < cut) {
    lastMarker = length
    length += 1
    ready = true
  }
}

// Reopening a durable log must not append a second marker.
export function restore() {
  if (seeded && ready) ready = false
}

export function reuseMarker() {
  if (!ready && lastMarker === cut) ready = true
}

export const cutInLog = () => cut >= 0 && cut <= length && length <= 5
export const markerIsDurable = () => lastMarker < length && lastMarker <= cut
export const readyForkIsSealed = () => !seeded || !ready || lastMarker === cut
export const prefixPreserved = () => !seeded || lastMarker === cut || (cut === length && localEvents === 0)
export const exactlyOneBoundary = () => !seeded || lastMarker !== cut || length === cut + 1 + localEvents
