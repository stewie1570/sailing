import { describe, expect, it } from 'vitest'
import { axisLever, deflection, steerResponse } from './gamepad'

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

  it('treats a missing or analog trigger reading as a usable amount', () => {
    expect(deflection(Number.NaN, 1)).toBe(0)
    expect(deflection(0, 1, 0.08)).toBe(0)
    const partial = deflection(0.5, 1, 0.08)
    const full = deflection(1, 1, 0.08)
    expect(partial).toBeGreaterThan(0)
    expect(partial).toBeLessThan(full)
    expect(full).toBe(1)
    expect(axisLever(Number.NaN, -1)).toBe(0)
    expect(axisLever(-1, -1)).toBeCloseTo(1)
    expect(axisLever(1, -1)).toBeCloseTo(-1)
  })
})
