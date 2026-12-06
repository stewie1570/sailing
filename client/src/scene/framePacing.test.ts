import { describe, expect, it } from 'vitest'
import { createFramePacer } from './framePacing'

describe('createFramePacer', () => {
  it('locks to every second vsync on a jittery 60 Hz clock', () => {
    const pacer = createFramePacer(30)
    // Realistic 60 Hz timestamps with ±0.6 ms jitter around 16.67 ms steps.
    const ticks = [0, 16.4, 32.9, 49.6, 66.2, 83.1, 99.5, 116.7, 133.0]
    const drawn = ticks.filter((t) => pacer.shouldAdvance(t))
    expect(drawn).toEqual([0, 32.9, 66.2, 99.5, 133.0])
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
    // Even if that frame finishes quickly and the next rAF arrives 16.7 ms later,
    // it must wait a full 33.3 ms slot instead of bursting at 60 FPS.
    expect(pacer.shouldAdvance(66.7)).toBe(false)
    expect(pacer.shouldAdvance(83.3)).toBe(true)
  })

  it('resumes cleanly after a long pause without catch-up bursts', () => {
    const pacer = createFramePacer(30)
    expect(pacer.shouldAdvance(0)).toBe(true)
    expect(pacer.shouldAdvance(5000)).toBe(true)
    expect(pacer.shouldAdvance(5016.7)).toBe(false)
    expect(pacer.shouldAdvance(5033.3)).toBe(true)
  })
})
