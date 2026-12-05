import { describe, expect, it } from 'vitest'
import {
  chartMetresPerPixel,
  chartScrollTo,
  chartSheetSize,
  chartViewOf,
  NEAR_METRES,
  noGoBoundaryPoint,
  noGoSector,
  NO_GO_HALF,
  sailingSector,
} from './chartFrame'

const worldW = 8000
const worldH = 6000

describe('chartMetresPerPixel', () => {
  it('covers a wide frame with the full chart width', () => {
    // Map is 4:3, the frame is 2:1, so the width is the side that fits exactly.
    expect(chartMetresPerPixel('lake', worldW, worldH, 400, 200)).toBe(20)
    expect(chartSheetSize(worldW, worldH, 20, 400, 200)).toEqual({ sheetW: 400, sheetH: 300 })
  })

  it('covers a tall frame with the full chart height', () => {
    expect(chartMetresPerPixel('lake', worldW, worldH, 200, 400)).toBe(15)
    expect(chartSheetSize(worldW, worldH, 15, 200, 400)).toEqual({ sheetW: 8000 / 15, sheetH: 400 })
  })

  it('shows the whole chart when the frame matches it', () => {
    const mpp = chartMetresPerPixel('lake', worldW, worldH, 400, 300)
    expect(chartSheetSize(worldW, worldH, mpp, 400, 300)).toEqual({ sheetW: 400, sheetH: 300 })
  })

  it('keeps Near as a fixed width across the frame', () => {
    expect(chartMetresPerPixel('near', worldW, worldH, 200, 150)).toBe(NEAR_METRES / 200)
  })
})

describe('chart scrolling', () => {
  it('starts the lake in the middle of the overflow', () => {
    const mpp = 20
    const sheet = chartSheetSize(worldW, worldH, mpp, 400, 200)
    const scroll = chartScrollTo(0, 0, worldW, worldH, mpp, sheet.sheetW, sheet.sheetH, 400, 200)
    expect(scroll.left).toBe(0)
    expect(scroll.top).toBe(50)
  })

  it('reaches both ends of the chart', () => {
    const mpp = 20
    const sheet = chartSheetSize(worldW, worldH, mpp, 400, 200)
    const north = chartScrollTo(0, -worldH / 2, worldW, worldH, mpp, sheet.sheetW, sheet.sheetH, 400, 200)
    const south = chartScrollTo(0, worldH / 2, worldW, worldH, mpp, sheet.sheetW, sheet.sheetH, 400, 200)
    expect(north.top).toBe(0)
    expect(south.top).toBe(sheet.sheetH - 200)
    const seen = chartViewOf(south.left, south.top, worldW, worldH, mpp, 400, 200)
    expect(seen.cz + seen.heightM / 2).toBeCloseTo(worldH / 2)
  })

  it('can scroll a close scale across the whole lake', () => {
    const viewW = 200
    const viewH = 150
    const mpp = chartMetresPerPixel('near', worldW, worldH, viewW, viewH)
    const sheet = chartSheetSize(worldW, worldH, mpp, viewW, viewH)
    const west = chartScrollTo(-worldW / 2, 0, worldW, worldH, mpp, sheet.sheetW, sheet.sheetH, viewW, viewH)
    const east = chartScrollTo(worldW / 2, 0, worldW, worldH, mpp, sheet.sheetW, sheet.sheetH, viewW, viewH)
    expect(west.left).toBe(0)
    expect(east.left).toBeGreaterThan(west.left)
    const seen = chartViewOf(east.left, east.top, worldW, worldH, mpp, viewW, viewH)
    expect(seen.cx + seen.widthM / 2).toBeCloseTo(worldW / 2)
    expect(seen.cx - seen.widthM / 2).toBeGreaterThan(-worldW / 2)
  })

  it('round-trips a scrolled centre', () => {
    const mpp = chartMetresPerPixel('mid', worldW, worldH, 240, 180)
    const sheet = chartSheetSize(worldW, worldH, mpp, 240, 180)
    const scroll = chartScrollTo(1200, -800, worldW, worldH, mpp, sheet.sheetW, sheet.sheetH, 240, 180)
    const seen = chartViewOf(scroll.left, scroll.top, worldW, worldH, mpp, 240, 180)
    expect(seen.cx).toBeCloseTo(1200)
    expect(seen.cz).toBeCloseTo(-800)
  })
})

describe('noGoSector', () => {
  function wrap(angle: number) {
    let d = angle % (Math.PI * 2)
    if (d > Math.PI) d -= Math.PI * 2
    if (d < -Math.PI) d += Math.PI * 2
    return d
  }

  function mid(windFromDeg: number) {
    const sector = noGoSector(windFromDeg)
    return wrap((sector.start + sector.end) / 2)
  }

  it('is a 90° slice, 45° either side of the wind', () => {
    const sector = noGoSector(20)
    expect(sector.end - sector.start).toBeCloseTo(Math.PI / 2)
    expect(sector.end - sector.start).toBeCloseTo(NO_GO_HALF * 2)
  })

  it('points up the chart when the wind is from the north', () => {
    // Canvas 0 is east. North, up the chart, is -π/2.
    expect(mid(0)).toBeCloseTo(-Math.PI / 2)
  })

  it('points right when the wind is from the east', () => {
    expect(mid(90)).toBeCloseTo(0)
  })

  it('follows the wind around the compass', () => {
    // South is down the chart, west is left.
    expect(mid(180)).toBeCloseTo(Math.PI / 2)
    expect(mid(270)).toBeCloseTo(Math.PI)
    // 10° west of north still sits just west of straight up.
    expect(mid(350)).toBeCloseTo(-Math.PI / 2 - (10 * Math.PI) / 180)
  })

  it('continues each boundary outward, 45° either side of the wind', () => {
    const { start, end } = noGoSector(0)
    const left = noGoBoundaryPoint(start, 68)
    const right = noGoBoundaryPoint(end, 68)
    // North wind. Up the chart is -y. The two edges leave 45° west and east of that.
    expect(left.x).toBeLessThan(0)
    expect(left.y).toBeLessThan(0)
    expect(right.x).toBeGreaterThan(0)
    expect(right.y).toBeLessThan(0)
    expect(Math.hypot(left.x, left.y)).toBeCloseTo(68)
    expect(Math.hypot(right.x, right.y)).toBeCloseTo(68)
    expect(Math.atan2(left.y, left.x)).toBeCloseTo(start)
    expect(Math.atan2(right.y, right.x)).toBeCloseTo(end)
  })

  it('fills the rest of the circle, 270° outside the no-go slice', () => {
    const zone = noGoSector(40)
    const rest = sailingSector(40)
    expect(rest.start).toBeCloseTo(zone.end)
    expect(rest.end).toBeCloseTo(zone.start)
    let span = rest.end - rest.start
    if (span <= 0) span += Math.PI * 2
    expect(span).toBeCloseTo(Math.PI * 1.5)
  })
})
