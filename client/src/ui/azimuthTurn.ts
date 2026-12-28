import { azimuthFromPointer, wrapAzimuth } from '../scene/boat/pods'

/** Coordinates are relative to the centre of the stationary 160-unit dial. */
export function beginAzimuthTurn(order: number, startX: number, startY: number, snapOnRelease?: (angle: number) => number) {
  const start = azimuthFromPointer(startX, startY)
  let dragging = false
  let last = order
  return (x: number, y: number, released: boolean) => {
    // Allow a little finger jitter. Once a drag starts, coming back to the
    // starting point restores the original order instead of triggering a tap.
    if (Math.hypot(x - startX, y - startY) >= 3) dragging = true
    if (!dragging) {
      if (!released) return null
      last = start
    } else if (Math.hypot(x, y) > 7) {
      last = wrapAzimuth(order + azimuthFromPointer(x, y) - start)
    } else if (!released || !snapOnRelease) {
      return null
    }
    return released && snapOnRelease ? snapOnRelease(last) : last
  }
}
