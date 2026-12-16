import { afterEach, describe, expect, it } from 'vitest'
import {
  followWind, getWind, getWindDebug, getWindDisplay, MS_TO_KN, releaseWind, resetWind,
  setWindRandom, steadyWaveScale, stepWind, WIND_HOLD_MAX_S, WIND_SHIFT_S,
} from './wind'

function advance(seconds: number, hz = 2) {
  for (let i = 0; i < seconds * hz; i++) stepWind(1 / hz)
}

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

  it.each([
    { from: 18, to: 22, seconds: 45 },
    { from: 22, to: 18, seconds: 90 },
  ])('lets the wind reach $to knots before the waves settle over $seconds seconds', ({ from, to, seconds }) => {
    setWindRandom(() => 0.8) // Four knots up, or back down at the 25-knot cap.
    resetWind(0, from / MS_TO_KN)
    const start = getWind().waveScale
    const target = steadyWaveScale(to / MS_TO_KN)
    advance(getWindDebug().steadyFor + WIND_SHIFT_S)
    expect(getWindDisplay().kn).toBe(to)
    expect(getWind().shifting).toBe(false)
    const remaining = (getWind().waveScale - target) / (start - target)
    expect(remaining).toBeGreaterThan(0.6)
    expect(remaining).toBeLessThan(1)
    advance(seconds)
    const settled = (getWind().waveScale - target) / (start - target)
    expect(settled / remaining).toBeCloseTo(0.05, 3)
    resetWind()
    expect(getWind().waveScale).toBe(1)
  })

  it('joins a lull with the host’s residual waves and follows live samples without a second decay', () => {
    const light = 6 / MS_TO_KN
    followWind(0, light, false, true, 1.3)
    expect(getWindDisplay().kn).toBe(6)
    expect(getWind().waveScale).toBe(1.3)
    followWind(0, light, false, false, 1.1)
    expect(getWind().waveScale).toBe(1.3)
    advance(2, 60)
    expect(getWind().waveScale).toBeCloseTo(1.1, 2)
  })

  it('builds waves locally for older hosts and gives the same decay at different frame rates', () => {
    const residual = (hz: number) => {
      followWind(0, 18 / MS_TO_KN, false, true)
      followWind(0, 6 / MS_TO_KN, false, false)
      advance(10, hz)
      expect(getWindDisplay().kn).toBe(6)
      return getWind().waveScale
    }
    const scale = residual(20)
    expect(scale).toBeGreaterThan(steadyWaveScale(6 / MS_TO_KN))
    expect(scale).toBeLessThan(1)
    expect(residual(60)).toBeCloseTo(scale, 3)
  })
})
