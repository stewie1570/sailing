import { describe, expect, it } from 'vitest'
import { createFramePacer } from './framePacing'

describe('createFramePacer', () => {
  it.each([60, 120])('maintains 40 FPS on a jittery %i Hz display', (hz) => {
    const pacer = createFramePacer(40)
    const ticks = Array.from({ length: hz * 10 }, (_, i) => (i * 1000) / hz + (i % 2))
    expect(ticks.filter((now) => pacer.shouldAdvance(now))).toHaveLength(400)
  })

  it('locks to every second vsync on a jittery 60 Hz clock', () => {
    const pacer = createFramePacer(30)
    // Realistic 60 Hz timestamps with ±0.6 ms jitter around 16.67 ms steps.
    const ticks = [0, 16.4, 32.9, 49.6, 66.2, 83.1, 99.5, 116.7, 133.0]
    const drawn = ticks.filter((t) => pacer.shouldAdvance(t))
    expect(drawn).toEqual([0, 32.9, 66.2, 99.5, 133.0])
  })

  it('keeps the next slot when Firefox delivers a callback several ms late', () => {
    const pacer = createFramePacer(30)
    // Desktop Firefox on Ubuntu, relative to the first callback. Re-anchoring
    // at 38 ms would skip the 65 ms draw and leave a 61 ms gap.
    const ticks = [0, 23, 38, 56, 65, 99, 122, 133, 156, 172, 189, 206]
    expect(ticks.filter((t) => pacer.shouldAdvance(t))).toEqual([0, 38, 65, 99, 133, 172, 206])
  })

  it('holds the 30 FPS cap over ten seconds of sustained jitter', () => {
    const pacer = createFramePacer(30)
    let draws = 0
    let last = -Infinity
    for (let i = 0; i < 600; i++) {
      const now = i * (1000 / 60) + [0, 3, 7, -1, 2, -4][i % 6]
      if (!pacer.shouldAdvance(now)) continue
      expect(now - last).toBeGreaterThan(22)
      expect(now + 2).toBeGreaterThanOrEqual(draws * (1000 / 30))
      last = now
      draws++
    }
    expect(draws).toBe(300)
  })

  it('caps at 30 FPS on 120 Hz displays (every fourth vsync)', () => {
    const pacer = createFramePacer(30)
    const drawn: number[] = []
    for (let i = 0; i <= 12; i++) {
      const t = i * (1000 / 120)
      if (pacer.shouldAdvance(t)) drawn.push(i)
    }
    expect(drawn).toEqual([0, 4, 8, 12])
  })

  it('never bursts back-to-back frames after a slow tablet frame', () => {
    const pacer = createFramePacer(30)
    expect(pacer.shouldAdvance(0)).toBe(true)
    // Slow frame: next rAF arrives at 50 ms (3 vsyncs = 20 FPS).
    expect(pacer.shouldAdvance(50)).toBe(true)
    // Even if that frame finishes quickly, skip the next 60 Hz refresh.
    expect(pacer.shouldAdvance(66.7)).toBe(false)
    expect(pacer.shouldAdvance(72)).toBe(false)
    expect(pacer.shouldAdvance(83.3)).toBe(true)
  })

  it('resumes cleanly after a long pause without catch-up bursts', () => {
    const pacer = createFramePacer(30)
    expect(pacer.shouldAdvance(0)).toBe(true)
    expect(pacer.shouldAdvance(5000)).toBe(true)
    expect(pacer.shouldAdvance(5016.7)).toBe(false)
    expect(pacer.shouldAdvance(5030)).toBe(false)
    expect(pacer.shouldAdvance(5033.3)).toBe(true)
  })
})
