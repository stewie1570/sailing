import { afterEach, describe, expect, it, vi } from 'vitest'
import { environment, updateEnvironment } from './environment'
import { CLEAR_FAR, fogAmount, fogFarPlane, fogSeconds, startFog } from './fog'

describe('lake fog', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('varies the gaps, duration and strength with about a quarter of the time foggy', () => {
    const durations = new Set<number>()
    const gaps = new Set<number>()
    const peaks = new Set<number>()
    let foggy = 0
    let start = 0
    let end = 0
    let peak = 0
    const seconds = 480 * 1000
    for (let t = 0; t < seconds; t++) {
      const amount = fogAmount(t)
      if (amount > 0) {
        if (!peak) {
          start = t
          gaps.add(start - end)
        }
        peak = Math.max(peak, amount)
        foggy++
      } else if (peak) {
        end = t
        durations.add(end - start)
        peaks.add(peak)
        peak = 0
      }
    }
    expect(foggy / seconds).toBeCloseTo(0.25, 2)
    expect(gaps.size).toBeGreaterThan(100)
    expect(durations.size).toBeGreaterThan(50)
    expect(Math.min(...durations)).toBeGreaterThanOrEqual(75)
    expect(Math.max(...durations)).toBeLessThanOrEqual(165)
    expect(Math.min(...peaks)).toBeLessThan(0.3)
    expect(Math.max(...peaks)).toBeGreaterThan(0.95)
    expect(Math.max(...peaks)).toBeLessThanOrEqual(1)
  })

  it('eases in and out over 30 seconds each with a steady interval between', () => {
    const samples = Array.from({ length: 480 }, (_, t) => fogAmount(t))
    const first = samples.findIndex(value => value > 0)
    const last = samples.findLastIndex(value => value > 0)
    const peak = Math.max(...samples)
    expect(samples[first]).toBeLessThan(0.005)
    expect(samples[last]).toBeLessThan(0.005)
    for (let i = 1; i <= 30; i++) {
      expect(samples[first + i]).toBeGreaterThan(samples[first + i - 1])
      expect(samples[last - i]).toBeGreaterThan(samples[last - i + 1])
    }
    expect(samples.slice(first + 30, last - 29).every(value => value === peak)).toBe(true)
  })

  it('lets a late joiner follow the same spell and future forecast without frame ticks', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
    startFog(100)
    now.mockReturnValue(6500)
    const snapshot = fogSeconds()
    const expected = fogAmount(snapshot)
    expect(expected).toBeGreaterThan(0)
    now.mockReturnValue(40_000)
    startFog(snapshot)
    expect(fogAmount(fogSeconds())).toBe(expected)
    now.mockReturnValue(40_000 + 1_440_000)
    expect(fogSeconds()).toBe(snapshot + 1440)
    expect(fogAmount(fogSeconds())).toBe(fogAmount(snapshot + 1440))
  })

  it('clips only fully obscured scenery and restores the clear view as fog lifts', () => {
    const far = (amount: number) => {
      updateEnvironment(720, amount)
      return fogFarPlane(amount, environment.fogDensity)
    }
    expect(far(0)).toBe(CLEAR_FAR)
    const mist = far(0.25)
    expect(mist).toBeLessThan(CLEAR_FAR)
    expect(far(1)).toBeLessThan(mist)
    for (let i = 100; i >= 25; i--) {
      const depth = far(i / 100)
      const contrast = Math.exp(-((depth * environment.fogDensity) ** 2))
      expect(contrast).toBeLessThan(1 / 255)
    }
    expect(far(0.24)).toBe(CLEAR_FAR)
    expect(far(0)).toBe(CLEAR_FAR)
  })

  it('softens the sun and restores clear visibility when fog lifts', () => {
    updateEnvironment(720)
    const density = environment.fogDensity
    const sun = environment.sunColor.clone()
    updateEnvironment(720, 0.25)
    const mist = environment.fogDensity
    expect(mist).toBeGreaterThan(density)
    updateEnvironment(720, 1)
    expect(environment.fogDensity).toBeGreaterThan(mist)
    expect(environment.sunColor.r).toBeLessThan(sun.r)
    updateEnvironment(720, 0)
    expect(environment.fogDensity).toBe(density)
    expect(environment.sunColor).toEqual(sun)
  })
})
