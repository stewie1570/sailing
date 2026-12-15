import { afterEach, describe, expect, it } from 'vitest'
import {
  followWind, getWind, getWindDisplay, MS_TO_KN, releaseWind, resetWind,
  setWindRandom, stepWind, WIND_HOLD_MAX_S, WIND_SHIFT_S,
} from './wind'

describe('lake wind speed', () => {
  afterEach(() => {
    releaseWind()
    setWindRandom(Math.random)
    resetWind()
  })

  it('starts at 18 knots and stays within 6–25 knots through repeated increases', () => {
    setWindRandom(() => 0.8) // Ask for another four knots on every shift.
    resetWind()
    expect(getWindDisplay().kn).toBe(18)
    let fastest = 0
    for (let t = 0; t < 3 * (WIND_HOLD_MAX_S + WIND_SHIFT_S); t += 0.5) {
      stepWind(0.5)
      const kn = getWind().speed * MS_TO_KN
      fastest = Math.max(fastest, kn)
      expect(kn).toBeGreaterThanOrEqual(6)
      expect(kn).toBeLessThanOrEqual(25)
    }
    expect(fastest).toBeCloseTo(22)
  })

  it('caps resets, room snapshots and live wind updates at 25 knots', () => {
    const strong = 30 / MS_TO_KN
    resetWind(0, strong)
    expect(getWindDisplay().kn).toBe(25)
    followWind(0, strong, false, true)
    expect(getWindDisplay().kn).toBe(25)
    followWind(0, strong, false, false)
    stepWind(0.5)
    expect(getWind().speed * MS_TO_KN).toBeCloseTo(25)
  })
})
