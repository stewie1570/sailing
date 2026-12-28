import { describe, expect, it } from 'vitest'
import { snapFerryAzimuth } from '../scene/boat/pods'
import { beginAzimuthTurn } from './azimuthTurn'

describe('azimuth dial', () => {
  it('waits for release to aim directly and tolerates slight tap movement', () => {
    const turn = beginAzimuthTurn(0, 60, 0)
    expect(turn(60, 1, false)).toBeNull()
    expect(turn(60, 0, true)).toBeCloseTo(-Math.PI / 2)
  })

  it('turns relative to the initial order and keeps the offset on release', () => {
    const turn = beginAzimuthTurn(Math.PI / 4, 60, 0)
    expect(turn(0, 60, false)).toBeCloseTo(-Math.PI / 4)
    expect(turn(0, 60, true)).toBeCloseTo(-Math.PI / 4)
  })

  it('keeps a drag relative when it returns to its starting point', () => {
    const turn = beginAzimuthTurn(0, 60, 0)
    expect(turn(0, -60, false)).toBeCloseTo(Math.PI / 2)
    expect(turn(60, 0, true)).toBeCloseTo(0)
  })

  it('wraps across astern and ignores the undefined angle at the centre', () => {
    const turn = beginAzimuthTurn(3 * Math.PI / 4, -40, 40)
    expect(turn(0, 0, false)).toBeNull()
    expect(turn(40, 40, true)).toBeCloseTo(-3 * Math.PI / 4)
  })

  it.each([0, 90, 180, 270])('snaps ferry taps within 5° on either side of %i°', target => {
    for (const offset of [-5.01, -5, -2, 2, 5, 5.01]) {
      const angle = (target + offset) * Math.PI / 180
      const x = -60 * Math.sin(angle), y = -60 * Math.cos(angle)
      const tap = beginAzimuthTurn(0, x, y, snapFerryAzimuth)
      const expected = Math.abs(offset) <= 5 ? target * Math.PI / 180 : angle
      const result = tap(x, y, true)!
      expect(Math.sin(result)).toBeCloseTo(Math.sin(expected), 10)
      expect(Math.cos(result)).toBeCloseTo(Math.cos(expected), 10)
    }
  })

  it('snaps the relative order only on release and leaves the Eclipse dial precise', () => {
    const offset = 4 * Math.PI / 180
    const turn = beginAzimuthTurn(offset, 60, 0, snapFerryAzimuth)
    expect(turn(0, -60, false)).toBeCloseTo(Math.PI / 2 + offset)
    expect(turn(0, -60, true)).toBe(Math.PI / 2)
    expect(beginAzimuthTurn(offset, 60, 0)(0, -60, true)).toBeCloseTo(Math.PI / 2 + offset)
  })

  it('uses the last valid angle when a ferry drag ends in the centre', () => {
    const turn = beginAzimuthTurn(0, 0, -60, snapFerryAzimuth)
    expect(turn(60, -3, false)).not.toBe(-Math.PI / 2)
    expect(turn(0, 0, true)).toBe(-Math.PI / 2)
  })
})
