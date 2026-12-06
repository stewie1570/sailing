import { noGoBoundaryPoint, noGoSector, sailingSector } from '../chartFrame'

/** Bow of the lesson hull, in the boat's own units. The hull path starts at y = -84. */
const HULL_BOW = 84

/**
 * The chart's sailboat glyph. The irons circle sits just past the bow, and
 * each edge of the slice keeps going out to the longer ray.
 */
const CHART_BOW = 12
const CHART_RADIUS = 30
const CHART_RAY = 68

/** Circle and ray sized like the chart marker, scaled to this lesson boat. */
export function noGoHaloSize(scale: number) {
  const radius = (HULL_BOW * scale * CHART_RADIUS) / CHART_BOW
  return {
    radius,
    ray: (radius * CHART_RAY) / CHART_RADIUS,
    arcWidth: (radius * 1.25) / CHART_RADIUS,
    rayWidth: (radius * 1.5) / CHART_RADIUS,
  }
}

function fmt(n: number) {
  return n.toFixed(2)
}

/** Pie or just the arc. Sweep is clockwise, matching the chart's canvas. */
export function sectorPath(radius: number, start: number, end: number, pie: boolean) {
  const a = noGoBoundaryPoint(start, radius)
  const b = noGoBoundaryPoint(end, radius)
  let span = end - start
  if (span <= 0) span += Math.PI * 2
  const large = span > Math.PI ? 1 : 0
  const head = pie ? `M0 0 L${fmt(a.x)} ${fmt(a.y)}` : `M${fmt(a.x)} ${fmt(a.y)}`
  const arc = `A${fmt(radius)} ${fmt(radius)} 0 ${large} 1 ${fmt(b.x)} ${fmt(b.y)}`
  return pie ? `${head} ${arc} Z` : `${head} ${arc}`
}

/** Paths for the chart's sailboat mark: green where the boat can sail, red into the wind, edges continued. */
export function noGoHaloPaths(windFrom: number, scale: number) {
  const size = noGoHaloSize(scale)
  const { radius, ray } = size
  const windFromDeg = (windFrom * 180) / Math.PI
  const zone = noGoSector(windFromDeg)
  const open = sailingSector(windFromDeg)
  const rays = [zone.start, zone.end]
    .map((angle) => {
      const inner = noGoBoundaryPoint(angle, radius)
      const outer = noGoBoundaryPoint(angle, ray)
      return `M${fmt(inner.x)} ${fmt(inner.y)} L${fmt(outer.x)} ${fmt(outer.y)}`
    })
    .join(' ')
  return {
    ...size,
    green: sectorPath(radius, open.start, open.end, true),
    greenArc: sectorPath(radius, open.start, open.end, false),
    red: sectorPath(radius, zone.start, zone.end, true),
    rays,
  }
}
