import { describe, expect, it } from 'vitest'
import { NO_GO_HALF, noGoBoundaryPoint, noGoSector } from '../chartFrame'
import { noGoHaloPaths, noGoHaloSize, sectorPath } from './noGo'

describe('noGoHaloSize', () => {
  it('scales the chart marker to the lesson hull', () => {
    const size = noGoHaloSize(0.46)
    // Hull bow is 84. The chart circle is 30px past a 12px bow.
    expect(size.radius).toBeCloseTo((84 * 0.46 * 30) / 12)
    expect(size.ray / size.radius).toBeCloseTo(68 / 30)
    expect(size.arcWidth / size.radius).toBeCloseTo(1.25 / 30)
    expect(size.rayWidth / size.radius).toBeCloseTo(1.5 / 30)
  })
})

describe('sectorPath', () => {
  it('draws the long way clockwise for the open water, and the short slice for irons', () => {
    const zone = noGoSector(0)
    const radius = 40
    const red = sectorPath(radius, zone.start, zone.end, true)
    const green = sectorPath(radius, zone.end, zone.start, true)
    expect(red).toContain('A40.00 40.00 0 0 1')
    expect(green).toContain('A40.00 40.00 0 1 1')
    expect(red.startsWith('M0 0 L')).toBe(true)
    expect(red.endsWith('Z')).toBe(true)
  })
})

describe('noGoHaloPaths', () => {
  it('points the red slice upwind and continues both edges past the circle', () => {
    const mark = noGoHaloPaths(0, 1)
    const zone = noGoSector(0)
    const mid = noGoBoundaryPoint((zone.start + zone.end) / 2, mark.radius)
    expect(mid.y).toBeLessThan(0)
    expect(mid.x).toBeCloseTo(0)
    expect(Math.abs(zone.end - zone.start)).toBeCloseTo(NO_GO_HALF * 2)

    const edge = noGoBoundaryPoint(zone.start, mark.radius)
    const tip = noGoBoundaryPoint(zone.start, mark.ray)
    expect(mark.rays).toContain(`M${edge.x.toFixed(2)} ${edge.y.toFixed(2)}`)
    expect(mark.rays).toContain(`L${tip.x.toFixed(2)} ${tip.y.toFixed(2)}`)
    expect(mark.greenArc.startsWith('M')).toBe(true)
    expect(mark.greenArc.endsWith('Z')).toBe(false)
  })
})
