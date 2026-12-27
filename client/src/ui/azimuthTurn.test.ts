import { describe, expect, it } from 'vitest'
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
})
