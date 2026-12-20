import { MathUtils } from 'three'

// One spell per eight real minutes. Its 75–165 seconds include both fades,
// so the mean time with any fog is 120 / 480 = 25%.
const WINDOW = 480
const FADE = 30
let originMs = 0

/** Start at a random point in the forecast, or pick up the host's exact clock. */
export function startFog(seconds = Math.random() * 1e9) {
  originMs = performance.now() - seconds * 1000
}

export function fogSeconds() {
  return (performance.now() - originMs) / 1000
}

// MurmurHash3's integer finalizer gives each draw a repeatable value in [0, 1).
// Guests can sample the same weather without replaying earlier spells.
function draw(index: number) {
  let x = Math.imul(index ^ (index >>> 16), 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  return ((x ^ (x >>> 16)) >>> 0) / 2 ** 32
}

export function fogAmount(seconds: number) {
  const window = Math.floor(seconds / WINDOW)
  const seed = window * 3
  const duration = 75 + 90 * draw(seed + 1)
  // Leave at least half a minute clear on either side of the window boundary.
  const start = 30 + (WINDOW - duration - 60) * draw(seed + 2)
  const age = seconds - window * WINDOW - start
  if (age <= 0 || age >= duration) return 0
  const peak = 0.25 + 0.75 * draw(seed + 3)
  return peak * MathUtils.smoothstep(Math.min(age, duration - age), 0, FADE)
}

export const CLEAR_FAR = 45000
export const OPAQUE_HORIZON = 0.25

/** Once the sky meets the fog below the horizon, skip geometry beyond
 * exp(-3²) remaining contrast. Round up to avoid rebuilding the projection
 * for every small change during a fade. */
export function fogFarPlane(amount: number, density: number) {
  if (amount < OPAQUE_HORIZON) return CLEAR_FAR
  return Math.ceil(3 / density / 100) * 100
}
