/** Close chart window. A third of the old 1.8 km, matching the scaled lake. */
export const NEAR_METRES = 600

export type ChartSpan = 'lake' | 'mid' | 'near'

/** Boat-centred width halfway in scale between the whole chart and Near. */
export function midMetres(worldW: number) {
  return Math.sqrt(worldW * NEAR_METRES)
}

/**
 * Metres of lake per CSS pixel.
 * Lake covers the frame: one edge of the chart fills that side, and the other
 * side scrolls. Mid and Near keep a fixed width across the frame, so the rest
 * of the lake is a scroll away.
 */
export function chartMetresPerPixel(
  span: ChartSpan,
  worldW: number,
  worldH: number,
  viewW: number,
  viewH: number,
) {
  const safeW = Math.max(1, viewW)
  const safeH = Math.max(1, viewH)
  if (span === 'near') return NEAR_METRES / safeW
  if (span === 'mid') return midMetres(worldW) / safeW
  return Math.min(worldW / safeW, worldH / safeH)
}

/** Scale and pixel size of the whole chart for this frame. */
export function chartFrame(span: ChartSpan, worldW: number, worldH: number, viewW: number, viewH: number) {
  const mpp = chartMetresPerPixel(span, worldW, worldH, viewW, viewH)
  return { mpp, ...chartSheetSize(worldW, worldH, mpp, viewW, viewH) }
}

/** Pixel size of the whole chart at this scale. At least the frame, so it can scroll inside it. */
export function chartSheetSize(
  worldW: number,
  worldH: number,
  mpp: number,
  viewW: number,
  viewH: number,
) {
  let sheetW = worldW / mpp
  let sheetH = worldH / mpp
  // A fraction of a pixel of overflow would flash a scrollbar and hide nothing useful.
  if (!(sheetW > viewW + 1)) sheetW = viewW
  if (!(sheetH > viewH + 1)) sheetH = viewH
  return { sheetW, sheetH }
}

/** Scroll offsets that put this world point in the middle of the frame, clamped to the chart. */
export function chartScrollTo(
  cx: number,
  cz: number,
  worldW: number,
  worldH: number,
  mpp: number,
  sheetW: number,
  sheetH: number,
  viewW: number,
  viewH: number,
) {
  const left = (cx + worldW / 2) / mpp - viewW / 2
  const top = (cz + worldH / 2) / mpp - viewH / 2
  return {
    left: clamp(left, 0, Math.max(0, sheetW - viewW)),
    top: clamp(top, 0, Math.max(0, sheetH - viewH)),
  }
}

/** World window currently inside the frame. */
export function chartViewOf(
  scrollLeft: number,
  scrollTop: number,
  worldW: number,
  worldH: number,
  mpp: number,
  viewW: number,
  viewH: number,
) {
  return {
    cx: -worldW / 2 + (scrollLeft + viewW / 2) * mpp,
    cz: -worldH / 2 + (scrollTop + viewH / 2) * mpp,
    widthM: viewW * mpp,
    heightM: viewH * mpp,
  }
}

function clamp(value: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, value))
}
