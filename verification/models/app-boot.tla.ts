// One reload removes a row from a profile. The loader can finish its own
// work before the old plugin's asynchronous resource disposal completes.
let listed = true
let holdsResource = true
let loaderBusy = false
let announced = false
let awaitingReload = false
let generation = 0

export function removeEntry() {
  if (listed && generation < 2) {
    listed = false
    loaderBusy = true
    awaitingReload = true
    announced = false
  }
}

export function loaderSettles() {
  if (loaderBusy) loaderBusy = false
}

export function releaseResource() {
  if (!listed) holdsResource = false
}

export function announceReload() {
  if (awaitingReload && !holdsResource && !loaderBusy) {
    generation += 1
    awaitingReload = false
    announced = true
  }
}

export function reinsert() {
  if (announced && generation < 2) {
    listed = true
    holdsResource = true
    announced = false
  }
}

export const noPrematureSuccess = () => !announced || (!listed && !loaderBusy && !holdsResource)
export const ownsWhileListed = () => !listed || holdsResource
export const trackedRemoval = () => listed || awaitingReload || announced
export const atMostOncePerRemoval = () => generation <= 2 && !(announced && awaitingReload)
