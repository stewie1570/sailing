import { describe, expect, it } from 'vitest'
import { steerResponse } from './gamepad'

describe('steerResponse', () => {
  it('leaves a full push at full rate and softens a partial stick', () => {
    expect(steerResponse(0)).toBe(0)
    expect(steerResponse(1)).toBe(1)
    expect(steerResponse(-1)).toBe(-1)
    const half = steerResponse(0.5)
    expect(half).toBeGreaterThan(0.15)
    expect(half).toBeLessThan(0.3)
    expect(steerResponse(-0.5)).toBeCloseTo(-half)
  })
})
