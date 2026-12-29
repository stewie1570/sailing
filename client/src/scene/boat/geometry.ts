import * as THREE from 'three'
import { environment } from '../environment'
import { addCylinderBetween } from './meshParts'

/**
 * A 14 m cruising sloop, sized to the marina: beam about half a finger-pontoon
 * width, so it fits a slip with room to spare and still reads next to the dock.
 * Local space: +z bow, +x port (the starboard screw is the −x mirror), y = 0 at
 * the waterline. The mast and standing rigging live on this mesh. The boom,
 * mainsail, jib, spinnaker and masthead vane are separate so the sheets and furlers can move them.
 *
 * One Lambert mesh with vertex colours. The hull is a loft, not a stack of boxes,
 * and the triangle count stays in the low thousands. Collision uses the same
 * loft and the keel (see boatShape), not a box around it.
 */
const MAST_Z = 2.15
const MAST_H = 16.4
const MAST_R = 0.13
/** Boom and spinnaker-pole height above the deck at the mast. */
const BOOM_DROP = 1.95
const BOOM_R = 0.055
const SPREADERS: readonly (readonly [number, number])[] = [[0.38, 1.15], [0.62, 0.72]]
const RAIL_H = 0.62
const CABIN_X = 1.22
const CABIN_Z_BACK = 0.55
const CABIN_Z_FRONT = 4.15
const CABIN_SLOPE_Z = 3.35
const CABIN_H = 1.05

const STERN = -6.55
const BOW = 6.85

const TOPSIDE: RGB = [0.93, 0.94, 0.95]
const BOOT: RGB = [0.07, 0.1, 0.16]
const BOTTOM: RGB = [0.16, 0.38, 0.48]
const TEAK: RGB = [0.62, 0.48, 0.32]
const TEAK_DARK: RGB = [0.5, 0.38, 0.24]
const CABIN: RGB = [0.9, 0.91, 0.92]
const WINDOW: RGB = [0.12, 0.18, 0.24]
const METAL: RGB = [0.72, 0.74, 0.76]
const METAL_DARK: RGB = [0.42, 0.44, 0.47]
const KEEL: RGB = [0.14, 0.15, 0.17]
/** Bronze blade. Dark antifoul disappeared against the lake once it was under water. */
const BRONZE: RGB = [0.68, 0.48, 0.28]
const WOOD: RGB = [0.34, 0.22, 0.14]
const SAIL: RGB = [0.97, 0.95, 0.9]
const SAIL_BAND: RGB = [0.9, 0.88, 0.82]
/** A symmetric spinnaker. Red cloth with a gold panel, so it reads against the white jib. */
const SPIN: RGB = [0.86, 0.13, 0.1]
const SPIN_BAND: RGB = [0.95, 0.62, 0.16]
const VANE: RGB = [0.95, 0.42, 0.12]

type RGB = readonly [number, number, number]

interface Geo {
  pos: number[]
  col: number[]
  idx: number[]
}

function vert(g: Geo, x: number, y: number, z: number, color: RGB) {
  const i = g.pos.length / 3
  g.pos.push(x, y, z)
  g.col.push(color[0], color[1], color[2])
  return i
}

function quad(g: Geo, a: number, b: number, c: number, d: number) {
  g.idx.push(a, b, c, a, c, d)
}

function tri(g: Geo, a: number, b: number, c: number) {
  g.idx.push(a, b, c)
}

function smoothstep(e0: number, e1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/**
 * Widest station. Aft of here the deck edge is a fair run into the transom,
 * so the quarters are not pinched ahead of a wider stern.
 */
const STERN_JOIN = 0.38
/** Transom width as a fraction of the beam at the widest station, before the corner radius. */
const TRANSOM_BEAM = 0.8
/** Radius of the transom corner in plan, metres. */
const TRANSOM_RADIUS = 0.42

/** Height of the transom. The foot is a flat just under the waterline, then the topsides rise to the sheer. */
function transomHeight(v: number): number {
  const chine = 0.3
  if (v < chine) return -0.06
  const t = (v - chine) / (1 - chine)
  return -0.06 + 1.46 * Math.pow(t, 0.85)
}

function stationZ(u: number, v: number): number {
  const zKeel = STERN + (BOW - STERN) * u
  const rake = 1.05 * smoothstep(0.58, 1, u) - 0.22 * (1 - smoothstep(0, 0.16, u))
  return zKeel + rake * v
}

/** Tumblehome amidships. It fades out through the stern so the sheer is the widest point of the transom. */
function tumble(u: number): number {
  return 0.07 * (u >= STERN_JOIN ? 1 : smoothstep(0, STERN_JOIN, u))
}

function xShape(u: number, v: number): number {
  let shape = Math.pow(Math.sin(v * Math.PI * 0.5), 0.42)
  if (v > 0.78) {
    const t = (v - 0.78) / 0.22
    shape *= 1 - tumble(u) * t * t
  }
  return shape
}

/** Half-breadth before the stern fairing. The bow and the run forward of the widest station. */
function beamFactor(u: number): number {
  const entry = Math.sin(Math.PI * Math.pow(u, 0.72))
  const run = 0.7 + 0.3 * smoothstep(0.08, 0.32, u)
  const bowFine = 1 - 0.7 * smoothstep(0.84, 1, u)
  return 2.18 * entry * run * bowFine
}

/** Deck-edge half-beam. Aft of the widest station it opens in a single curve from the transom. */
function sheerHalf(u: number): number {
  const shape = xShape(u, 1)
  if (u >= STERN_JOIN) return beamFactor(u) * shape
  const join = beamFactor(STERN_JOIN) * xShape(STERN_JOIN, 1)
  const stern = join * TRANSOM_BEAM
  const s = u / STERN_JOIN
  const f = s * (2 - s)
  return stern + (join - stern) * f
}

interface SternCorner {
  uEnd: number
  cx: number
  cz: number
  ang0: number
  ang1: number
}

let cachedCorner: SternCorner | null = null

/** Circular fillet where the transom meets the topsides, tangent to both. */
function sternCorner(): SternCorner {
  if (cachedCorner) return cachedCorner
  const z0 = stationZ(0, 1)
  const x0 = sheerHalf(0)
  const du = 1e-3
  const dx = (sheerHalf(du) - x0) / du
  const dz = (stationZ(du, 1) - z0) / du
  const speed = Math.hypot(dx, dz)
  const outX = dx / speed
  const outZ = dz / speed
  const theta = Math.acos(Math.min(1, Math.max(-1, outX)))
  const tlen = TRANSOM_RADIUS * Math.tan(theta / 2)
  const sideX = x0 + outX * tlen
  const sideZ = z0 + outZ * tlen
  const cx = x0 - tlen
  const cz = z0 + TRANSOM_RADIUS
  cachedCorner = {
    uEnd: tlen / speed,
    cx,
    cz,
    ang0: -Math.PI / 2,
    ang1: Math.atan2(sideZ - cz, sideX - cx),
  }
  return cachedCorner
}

/** Sheer planform through the transom corner. Past the fillet this is the fair sheer. */
function sheerPlan(u: number): { x: number; z: number } {
  const sharp = { x: sheerHalf(u), z: stationZ(u, 1) }
  const corner = sternCorner()
  if (u >= corner.uEnd) return sharp
  const s = u / corner.uEnd
  const ang = corner.ang0 + (corner.ang1 - corner.ang0) * s
  const arcX = corner.cx + TRANSOM_RADIUS * Math.cos(ang)
  const arcZ = corner.cz + TRANSOM_RADIUS * Math.sin(ang)
  const w = smoothstep(0.82, 1, s)
  return {
    x: arcX * (1 - w) + sharp.x * w,
    z: arcZ * (1 - w) + sharp.z * w,
  }
}

/**
 * Stations along the hull. The transom corner is a short arc, so the stern
 * is sampled more tightly than the rest of the run.
 */
function loftUs(): number[] {
  const us: number[] = []
  const toe = 0.05
  const edge = 8
  const body = 32
  for (let i = 0; i < edge; i++) us.push((toe * i) / edge)
  for (let i = 1; i <= body; i++) us.push(toe + ((1 - toe) * i) / body)
  return us
}

/** Starboard hull point. u = 0 at the transom, 1 at the stem. v = 0 at the centreline bottom, 1 at the sheer. */
function hullPoint(u: number, v: number): THREE.Vector3 {
  const stem = smoothstep(0.8, 1, u)
  const rocker = Math.sin(Math.PI * Math.pow(Math.min(u, 0.94), 0.7))
  const keelY = (-0.22 - 0.52 * rocker) * (1 - stem) + 0.42 * stem
  const sheerY = 0.96 + 0.8 * Math.pow(u, 1.6) + 0.4 * Math.pow(1 - u, 2.15)
  let y = keelY + (sheerY - keelY) * Math.pow(v, 0.9)
  // Lift the aft foot up to the transom so the stern is not a deep canoe end.
  const sternBlend = 1 - smoothstep(0.02, 0.22, u)
  if (sternBlend > 0) y = y * (1 - sternBlend) + transomHeight(v) * sternBlend

  const deck = sheerHalf(u)
  const half = deck / xShape(u, 1)
  let x = half * xShape(u, v)
  let z = stationZ(u, v)
  const plan = sheerPlan(u)
  const scale = deck > 1e-4 ? plan.x / deck : 1
  x *= scale
  z += plan.z - stationZ(u, 1)
  return new THREE.Vector3(x, y, z)
}

/**
 * Parcel sits on the aft deck: behind the cockpit and inboard of the transom,
 * where the chase camera looks down onto the planks.
 */
function aftDeckPoint() {
  let best = hullPoint(0.14, 1)
  let score = Infinity
  for (let i = 1; i < 50; i++) {
    const p = hullPoint(i / 120, 1)
    if (p.z < -5.8 || p.z > -3.6) continue
    const next = Math.abs(p.z + 4.4)
    if (next < score) {
      score = next
      best = p
    }
  }
  return best
}

const aftDeck = aftDeckPoint()
export const CARGO_DECK = { x: 0, y: aftDeck.y, z: aftDeck.z }

function hullColor(y: number): RGB {
  if (y < -0.04) return BOTTOM
  if (y < 0.09) return BOOT
  return TOPSIDE
}

/** Snap the hull skin and deck to the same centreline at the stem. */
function loftPoint(u: number, v: number) {
  const p = hullPoint(u, v)
  if (p.x < 0.015) p.x = 0
  return p
}

function addHull(g: Geo) {
  const us = loftUs()
  // Keep the waterline stripe and sheer samples. The fair topsides between
  // them can skip alternate rings, saving 474 triangles for the running rigging.
  const levels = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 13, 14]
  const V = levels.length - 1
  const grid: number[][] = []
  const port: number[][] = []
  for (const u of us) {
    const row: number[] = []
    const mirror: number[] = []
    for (const level of levels) {
      const p = loftPoint(u, level / 14)
      // The transom face is one panel; keep the boot stripe from painting the whole stern grey.
      const c = u < 0.03 && p.y > -0.02 ? TOPSIDE : hullColor(p.y)
      const index = vert(g, p.x, p.y, p.z, c)
      row.push(index)
      mirror.push(p.x === 0 ? index : vert(g, -p.x, p.y, p.z, hullColor(p.y)))
    }
    grid.push(row)
    port.push(mirror)
  }
  for (let i = 0; i < us.length - 1; i++) {
    for (let j = 0; j < V; j++) {
      // Outward: starboard +x, port −x. u runs aft to bow, v runs keel to sheer.
      quad(g, grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j])
      quad(g, port[i][j], port[i + 1][j], port[i + 1][j + 1], port[i][j + 1])
    }
  }
  // Transom panel between the port and starboard stern stations. Outward is −z.
  for (let j = 0; j < V; j++) {
    quad(g, port[0][j], port[0][j + 1], grid[0][j + 1], grid[0][j])
  }
}

function addDeck(g: Geo) {
  // Planks have separate colours, but share the same sheer and crown at each station.
  const stations = loftUs().map((u) => {
    const edge = loftPoint(u, 1)
    return { edge, centerY: edge.y + 0.045 * Math.sin(Math.PI * u) }
  })
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i].edge
    const b = stations[i + 1].edge
    const plank = i % 2 === 0 ? TEAK : TEAK_DARK
    const c0 = vert(g, 0, stations[i].centerY, a.z, plank)
    const c1 = vert(g, 0, stations[i + 1].centerY, b.z, plank)
    const s0 = vert(g, a.x, a.y, a.z, plank)
    const p0 = vert(g, -a.x, a.y, a.z, plank)
    if (b.x === 0) {
      // Both halves end at a single point on the bow.
      tri(g, c0, c1, s0)
      tri(g, p0, c1, c0)
    } else {
      const s1 = vert(g, b.x, b.y, b.z, plank)
      const p1 = vert(g, -b.x, b.y, b.z, plank)
      quad(g, c0, c1, s1, s0)
      quad(g, p0, p1, c1, c0)
    }

    // Toe rail, a low lip just outside the sheer.
    for (const side of [1, -1]) {
      const o = 0.035
      const h = 0.07
      const a0 = vert(g, side * a.x, a.y, a.z, WOOD)
      const a1 = vert(g, side * (a.x + o), a.y + h, a.z, WOOD)
      const b0 = vert(g, side * b.x, b.y, b.z, WOOD)
      const b1 = vert(g, side * (b.x + o), b.y + h, b.z, WOOD)
      // Lip faces outboard.
      if (side > 0) quad(g, a0, a1, b1, b0)
      else quad(g, a0, b0, b1, a1)
    }
  }
}

function addBox(g: Geo, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: RGB) {
  const x0 = cx - sx / 2, x1 = cx + sx / 2
  const y0 = cy - sy / 2, y1 = cy + sy / 2
  const z0 = cz - sz / 2, z1 = cz + sz / 2
  const v = (x: number, y: number, z: number) => vert(g, x, y, z, color)
  const p = [
    v(x0, y0, z0), v(x1, y0, z0), v(x1, y1, z0), v(x0, y1, z0),
    v(x0, y0, z1), v(x1, y0, z1), v(x1, y1, z1), v(x0, y1, z1),
  ]
  quad(g, p[4], p[5], p[6], p[7])
  quad(g, p[1], p[0], p[3], p[2])
  quad(g, p[5], p[1], p[2], p[6])
  quad(g, p[0], p[4], p[7], p[3])
  quad(g, p[7], p[6], p[2], p[3])
  quad(g, p[0], p[1], p[5], p[4])
}

/** Cylinder along +y, base at y=0, then moved. */
function addMast(g: Geo, x: number, y0: number, z: number, height: number, r0: number, r1: number, sides: number, color: RGB) {
  const ring = (y: number, r: number) => {
    const ids: number[] = []
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2
      ids.push(vert(g, x + Math.cos(a) * r, y0 + y, z + Math.sin(a) * r, color))
    }
    return ids
  }
  const bottom = ring(0, r0)
  const top = ring(height, r1)
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides
    quad(g, bottom[i], top[i], top[j], bottom[j])
  }
  const tip = vert(g, x, y0 + height, z, color)
  for (let i = 0; i < sides; i++) tri(g, tip, top[i], top[(i + 1) % sides])
}

const ROOF_Y = hullPoint(0.62, 1).y + CABIN_H
const COAMING_Y = hullPoint(0.38, 1).y + 0.28

function addCabin(g: Geo) {
  const y0 = hullPoint(0.62, 1).y + 0.02
  const y1 = ROOF_Y
  const x = CABIN_X
  const zFront = CABIN_Z_FRONT
  const zBack = CABIN_Z_BACK
  const slope = CABIN_SLOPE_Z
  // Sides
  for (const s of [1, -1]) {
    const a = vert(g, s * x, y0, zBack, CABIN)
    const b = vert(g, s * x, y0, zFront, CABIN)
    const c = vert(g, s * x, y1, slope, CABIN)
    const d = vert(g, s * x, y1, zBack, CABIN)
    const e = vert(g, s * x * 0.72, y0 + 0.15, zFront + 0.05, CABIN)
    if (s > 0) {
      quad(g, a, d, c, b)
      tri(g, b, c, e)
    } else {
      quad(g, a, b, c, d)
      tri(g, b, e, c)
    }
  }
  // Roof
  const rf = [
    vert(g, -x, y1, zBack, CABIN), vert(g, x, y1, zBack, CABIN),
    vert(g, x, y1, slope, CABIN), vert(g, -x, y1, slope, CABIN),
  ]
  quad(g, rf[0], rf[3], rf[2], rf[1])
  // Bow wall, the sloped face under the mast. It has to face the foredeck.
  const lip = y0 + 0.15
  const nose = zFront + 0.05
  const topStbd = vert(g, -x, y1, slope, CABIN)
  const topPort = vert(g, x, y1, slope, CABIN)
  const botPort = vert(g, x * 0.72, lip, nose, CABIN)
  const botStbd = vert(g, -x * 0.72, lip, nose, CABIN)
  quad(g, topStbd, botStbd, botPort, topPort)
  addCabinFrontWindows(g, x, y1, slope, lip, nose)
  // Aft face, with a companionway cut suggested by a darker door
  const af = [
    vert(g, -x, y0, zBack, CABIN), vert(g, x, y0, zBack, CABIN),
    vert(g, x, y1, zBack, CABIN), vert(g, -x, y1, zBack, CABIN),
  ]
  quad(g, af[1], af[0], af[3], af[2])
  addBox(g, 0, y0 + 0.42, zBack + 0.02, 0.62, 0.78, 0.06, WOOD)

  // Side windows. The bow wall carries its own panes.
  for (const s of [1, -1]) {
    for (let k = 0; k < 3; k++) {
      const zc = zBack + 0.7 + k * 0.85
      addBox(g, s * (x + 0.012), y0 + 0.62, zc, 0.03, 0.32, 0.55, WINDOW)
    }
  }
}

/** Three panes on the cabin's bow wall, sitting just proud of the slope. */
function addCabinFrontWindows(g: Geo, x: number, y1: number, slope: number, lip: number, nose: number) {
  const at = (t: number, v: number) => new THREE.Vector3(
    (-x + 2 * x * t) * (1 - v) + (-x * 0.72 + 2 * x * 0.72 * t) * v,
    y1 * (1 - v) + lip * v,
    slope * (1 - v) + nose * v,
  )
  const outward = new THREE.Vector3().crossVectors(at(0, 1).sub(at(0, 0)), at(1, 0).sub(at(0, 0))).normalize()
  const margin = 0.08
  const gap = 0.05
  const pane = (1 - margin * 2 - gap * 2) / 3
  const v0 = 0.22
  const v1 = 0.7
  for (let i = 0; i < 3; i++) {
    const t0 = margin + i * (pane + gap)
    const t1 = t0 + pane
    addRaisedFace(g, [at(t0, v0), at(t0, v1), at(t1, v1), at(t1, v0)], outward, 0.02, 0.016, WINDOW)
  }
}

/** A quad lifted along `outward`, with a thin rim so the face reads from the side. */
function addRaisedFace(g: Geo, corners: THREE.Vector3[], outward: THREE.Vector3, lift: number, depth: number, color: RGB) {
  const proud = outward.clone().multiplyScalar(lift)
  const sunk = outward.clone().multiplyScalar(lift - depth)
  const outer = corners.map((p) => vert(g, p.x + proud.x, p.y + proud.y, p.z + proud.z, color))
  const inner = corners.map((p) => vert(g, p.x + sunk.x, p.y + sunk.y, p.z + sunk.z, color))
  quad(g, outer[0], outer[1], outer[2], outer[3])
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4
    quad(g, outer[i], inner[i], inner[j], outer[j])
  }
}

function addCockpit(g: Geo) {
  const deckY = hullPoint(0.38, 1).y
  const y0 = deckY - 0.42
  const y1 = COAMING_Y
  const x = 1.05
  const z0 = -3.15
  const z1 = 0.15
  // Floor and four walls.
  addBox(g, 0, y0 + 0.04, (z0 + z1) / 2, x * 2 - 0.08, 0.08, z1 - z0 - 0.08, TEAK_DARK)
  addBox(g, 0, (y0 + y1) / 2, z1, x * 2, y1 - y0, 0.08, WOOD)
  addBox(g, 0, (y0 + y1) / 2, z0, x * 2, y1 - y0, 0.08, WOOD)
  addBox(g, x, (y0 + y1) / 2, (z0 + z1) / 2, 0.08, y1 - y0, z1 - z0, WOOD)
  addBox(g, -x, (y0 + y1) / 2, (z0 + z1) / 2, 0.08, y1 - y0, z1 - z0, WOOD)
  // Benches
  addBox(g, 0.62, y0 + 0.28, (z0 + z1) / 2, 0.55, 0.22, z1 - z0 - 0.5, TEAK)
  addBox(g, -0.62, y0 + 0.28, (z0 + z1) / 2, 0.55, 0.22, z1 - z0 - 0.5, TEAK)
  // Pedestal only. The wheel is its own mesh so the helm can turn it.
  addBox(g, 0, y0 + 0.55, z0 + 0.85, 0.16, 0.7, 0.16, METAL_DARK)
}

/** Fin and bulb under the midship section. The mesh and the shore samples share this solid. */
const KEEL_FIN = {
  top: -0.62,
  topHalf: 0.07,
  fore: 1.15,
  aft: -1.35,
  foot: -1.85,
  footHalf: 0.05,
  footFore: 0.55,
  footAft: -0.85,
}
const KEEL_BULB = { y: -2.02, z: -0.15, width: 0.42, height: 0.28, length: 1.7 }

function addKeel(g: Geo) {
  const fin = KEEL_FIN
  const v = [
    vert(g, -fin.topHalf, fin.top, fin.fore, KEEL), vert(g, fin.topHalf, fin.top, fin.fore, KEEL),
    vert(g, fin.topHalf, fin.top, fin.aft, KEEL), vert(g, -fin.topHalf, fin.top, fin.aft, KEEL),
    vert(g, -fin.footHalf, fin.foot, fin.footFore, KEEL), vert(g, fin.footHalf, fin.foot, fin.footFore, KEEL),
    vert(g, fin.footHalf, fin.foot, fin.footAft, KEEL), vert(g, -fin.footHalf, fin.foot, fin.footAft, KEEL),
  ]
  quad(g, v[0], v[1], v[5], v[4])
  quad(g, v[3], v[7], v[6], v[2])
  quad(g, v[1], v[2], v[6], v[5])
  quad(g, v[3], v[0], v[4], v[7])
  quad(g, v[4], v[5], v[6], v[7])
  const bulb = KEEL_BULB
  addBox(g, 0, bulb.y, bulb.z, bulb.width, bulb.height, bulb.length, KEEL)
}

function addRig(g: Geo) {
  const deckY = hullPoint(0.7, 1).y
  const mastZ = MAST_Z
  const mastH = MAST_H
  addMast(g, 0, deckY, mastZ, mastH, MAST_R, 0.055, 8, METAL)
  const { head, liftExit, foredeck } = spinFrame()
  addCylinderBetween(g, 0, deckY + mastH - 0.03, mastZ, head.x, head.y, head.z, 0.048, METAL)
  addCylinderBetween(g, 0, liftExit.y, mastZ, 0, liftExit.y, liftExit.z, 0.04, BLOCK)
  addCylinderBetween(g, 0, foredeck.y - 0.085, foredeck.z, 0, foredeck.y, foredeck.z, 0.056, BLOCK)
  // Spreaders
  for (const [t, reach] of SPREADERS) {
    const y = deckY + mastH * t
    addBox(g, 0, y, mastZ, reach * 2, 0.04, 0.06, METAL_DARK)
  }
  // Gooseneck only. The boom swings on its own mesh.
  const boomY = deckY + BOOM_DROP
  addBox(g, 0, boomY, mastZ, 0.12, 0.1, 0.18, METAL_DARK)
  // Standing rigging.
  const tipY = deckY + mastH
  const bow = hullPoint(0.98, 1)
  const stern = hullPoint(0, 1)
  addCylinderBetween(g, 0, tipY - 0.05, mastZ, 0, bow.y + 0.15, bow.z - 0.15, 0.018, METAL_DARK)
  addCylinderBetween(g, 0, tipY - 0.05, mastZ, 0, stern.y, stern.z + 0.1, 0.018, METAL_DARK)
  // Cap shrouds to the chainplates, plus one lower.
  for (const s of [1, -1]) {
    const chain = hullPoint(0.68, 1)
    addCylinderBetween(g, 0, tipY - 0.3, mastZ, s * (chain.x - 0.05), chain.y + 0.05, chain.z, 0.016, METAL_DARK)
    const low = hullPoint(0.6, 1)
    addCylinderBetween(g, 0, deckY + mastH * 0.38, mastZ, s * (low.x - 0.05), low.y + 0.05, low.z + 0.4, 0.014, METAL_DARK)
  }
}

export const SHEET_RADIUS = 0.02
export const TRAVELER_LINE_RADIUS = 0.016
export const BLOCK: RGB = [0.43, 0.5, 0.54]
export const ROPE: RGB = [0.88, 0.76, 0.54]

// The traveler bridges the aft deck between the parcel and the backstay.
// With the boom amidships its end fitting is directly over the track.
const sternDeck = hullPoint(0.1, 1)
export const TRAVELER = {
  z: sternDeck.z,
  railY: sternDeck.y + 0.42,
  controlY: sternDeck.y + 0.53,
  limit: 1.16,
  turn: new THREE.Vector3(1.4, sternDeck.y + 0.625, sternDeck.z),
}
export const BOOM_END_INSET = 0.1
const BOOM_LEN = MAST_Z - TRAVELER.z + BOOM_END_INSET

function headsailStation(side: -1 | 1) {
  const x = side * (CABIN_X - 0.06)
  const lead = new THREE.Vector3(x, ROOF_Y + 0.05, MAST_Z - 0.45)
  const aft = new THREE.Vector3(x, lead.y, CABIN_Z_BACK)
  const base = new THREE.Vector3(side * 1.05, COAMING_Y, -1.55)
  const guide = new THREE.Vector3(base.x, base.y + 0.1, -0.32)
  // The spinnaker flies outside the shrouds. Sheets turn at the quarters,
  // guys farther forward on the rail. Both lead back to the cockpit.
  const rail = (u: number) => {
    const p = hullPoint(u, 1)
    return new THREE.Vector3(side * (p.x - 0.04), p.y + 0.09, p.z)
  }
  return { lead, aft, guide, base, bottom: COAMING_Y, sheet: rail(0.18), guy: rail(0.5) }
}

export const SHEETS = {
  main: {
    base: new THREE.Vector3(1.05, COAMING_Y, -3.15),
    guide: new THREE.Vector3(1.05, COAMING_Y + 0.1, -3.6),
    aft: TRAVELER.turn,
    bottom: aftDeck.y,
  },
  port: headsailStation(1),
  starboard: headsailStation(-1),
}

/** Batch the track, fixed blocks, deck runs and turns around each winch into the hull. */
function addSheetHardware(g: Geo) {
  const { railY, controlY, z, turn } = TRAVELER
  const line = { sides: 4 }
  const wheel = { sides: 6, capped: true }
  addBox(g, 0, railY, z, turn.x * 2 + 0.1, 0.058, 0.095, METAL)
  for (const side of [-1, 1]) {
    const x = side * turn.x
    addCylinderBetween(g, x, sternDeck.y, z, x, railY, z, 0.047, METAL)
    // The two car controls turn down through the deck outside the supports.
    const y = controlY - 0.032
    addCylinderBetween(g, x, y, z - 0.036, x, y, z + 0.036, 0.06, BLOCK, wheel)
    const drop = x + side * 0.055
    addCylinderBetween(g, drop, y, z, drop, sternDeck.y, z, TRAVELER_LINE_RADIUS, ROPE, line)
  }
  // A separate sheave above the port stop turns the mainsheet toward the winch.
  addCylinderBetween(g, turn.x, controlY, z, turn.x, turn.y, z, 0.029, METAL)
  addCylinderBetween(g, turn.x, turn.y - 0.038, z, turn.x, turn.y + 0.038, z, 0.065, BLOCK, wheel)
  for (const { lead, aft, sheet, guy, base } of [SHEETS.port, SHEETS.starboard]) {
    for (const p of [sheet, guy]) {
      addCylinderBetween(g, p.x, p.y - 0.095, p.z, p.x, p.y, p.z, 0.045, METAL, wheel)
      addCylinderBetween(g, p.x, p.y - 0.025, p.z, p.x, p.y + 0.025, p.z, 0.062, BLOCK, wheel)
      addCylinderBetween(g, p.x, p.y, p.z, base.x, base.y + 0.09, base.z, SHEET_RADIUS, ROPE, line)
    }
    for (const p of [lead, aft]) {
      addCylinderBetween(g, p.x, ROOF_Y, p.z, p.x, p.y + 0.029, p.z, 0.055, METAL, wheel)
    }
    addCylinderBetween(g, lead.x, lead.y, lead.z, aft.x, aft.y, aft.z, SHEET_RADIUS, ROPE, line)
  }
  for (const { aft, guide, base, bottom } of Object.values(SHEETS)) {
    const { x, y, z } = base
    addBox(g, x, y - 0.035, z, 0.27, 0.07, 0.27, TEAK_DARK)
    addCylinderBetween(g, x, y, z, x, y + 0.06, z, 0.125, METAL_DARK, { sides: 8, capped: true })
    addCylinderBetween(g, x, y + 0.06, z, x, y + 0.14, z, 0.095, ROPE, { sides: 8 })
    addCylinderBetween(g, guide.x, bottom, guide.z, guide.x, guide.y + 0.03, guide.z, 0.048, TEAK_DARK, wheel)
    addCylinderBetween(g, aft.x, aft.y, aft.z, guide.x, guide.y, guide.z, SHEET_RADIUS, ROPE, line)
    addCylinderBetween(g, guide.x, guide.y, guide.z, x, guide.y, z, SHEET_RADIUS, ROPE, line)
  }
}

/** Mooring leads at the feet of the forward and aft rail posts, each side. */
export const MOORING_LEADS = [0.06, 0.88].flatMap((u) => {
  const p = hullPoint(u, 1)
  p.y += 0.08
  return [p, new THREE.Vector3(-p.x, p.y, p.z)]
})

// Forward stanchions, pushpit and forward face of the mast.
const forwardPost = hullPoint(0.88, 1)
const pushpit = hullPoint(0.03, 1)
export const SLOOP_LIGHTS = {
  port: new THREE.Vector3(forwardPost.x, forwardPost.y + RAIL_H + 0.06, forwardPost.z),
  stern: new THREE.Vector3(0, pushpit.y + 0.7, pushpit.z - 0.05),
  mast: new THREE.Vector3(0, 7, MAST_Z + MAST_R + 0.04),
}

function addRails(g: Geo) {
  const rail = { sides: 4 }
  const stations = [0.06, 0.16, 0.28, 0.4, 0.52, 0.64, 0.76, 0.88]
  for (const s of [1, -1]) {
    const posts: THREE.Vector3[] = []
    for (const u of stations) {
      const p = hullPoint(u, 1)
      const x = s * (p.x - 0.02)
      addCylinderBetween(g, x, p.y, p.z, x, p.y + RAIL_H, p.z, 0.02, METAL, rail)
      posts.push(new THREE.Vector3(x, p.y + RAIL_H, p.z))
    }
    for (let i = 0; i < posts.length - 1; i++) {
      const a = posts[i]
      const b = posts[i + 1]
      addCylinderBetween(g, a.x, a.y, a.z, b.x, b.y, b.z, 0.012, METAL_DARK, rail)
    }
  }
  // Pulpit
  const bow = hullPoint(0.97, 1)
  for (const s of [1, -1]) {
    const x = s * 0.28
    addCylinderBetween(g, x, bow.y, bow.z - 0.35, x, bow.y + 0.7, bow.z - 0.15, 0.02, METAL, rail)
    addCylinderBetween(g, x, bow.y + 0.7, bow.z - 0.15, 0, bow.y + 0.72, bow.z + 0.15, 0.018, METAL, rail)
  }
  // Pushpit
  const stern = hullPoint(0.03, 1)
  for (const s of [1, -1]) {
    const x = s * 0.7
    addCylinderBetween(g, x, stern.y, stern.z, x, stern.y + 0.65, stern.z, 0.02, METAL, rail)
  }
  addCylinderBetween(g, -0.7, stern.y + 0.65, stern.z, 0.7, stern.y + 0.65, stern.z, 0.016, METAL, rail)
}

function toMesh(g: Geo, name = 'sailboat', doubleSide = false) {
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(g.col, 3))
  geo.setIndex(g.idx)
  geo.computeVertexNormals()
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshLambertMaterial({ vertexColors: true, side: doubleSide ? THREE.DoubleSide : THREE.FrontSide }),
  )
  mesh.name = name
  return mesh
}

/** Challenge cargo. Lay the teak and dark seams in strips around the
 * outside, keeping solid timber only for the rims and raised braces. */
export function buildCrate() {
  const g: Geo = { pos: [], col: [], idx: [] }
  addBox(g, 0, 0.05, 0, 1.25, 0.1, 1.15, TEAK_DARK)
  addBox(g, 0, 0.905, 0, 1.25, 0.09, 1.15, TEAK_DARK)

  const ring = (y: number, color: RGB) => [
    vert(g, 0.585, y, 0.535, color), vert(g, -0.585, y, 0.535, color),
    vert(g, -0.585, y, -0.535, color), vert(g, 0.585, y, -0.535, color),
  ]
  // Five boards separated by four 1 cm seams. Each strip wraps all
  // four walls, with a matching strip running across the lid.
  const strip = (row: number, seam: boolean, color: RGB) => {
    const y0 = 0.1 + row * 0.154 + (seam ? 0.144 : 0)
    const y1 = y0 + (seam ? 0.01 : 0.144)
    const lower = ring(y0, color), upper = ring(y1, color)
    for (let k = 0; k < 4; k++) {
      const next = (k + 1) % 4
      quad(g, lower[k], upper[k], upper[next], lower[next])
    }

    const x0 = -0.57 + row * 0.23 + (seam ? 0.22 : 0)
    const x1 = x0 + (seam ? 0.01 : 0.22)
    quad(g, vert(g, x0, 0.96, 0.53, color), vert(g, x1, 0.96, 0.53, color),
      vert(g, x1, 0.96, -0.53, color), vert(g, x0, 0.96, -0.53, color))
  }
  for (let row = 0; row < 5; row++) {
    strip(row, false, row % 2 ? TEAK_DARK : TEAK)
    if (row < 4) strip(row, true, WOOD)
  }
  for (const side of [-1, 1]) {
    const first = g.pos.length
    addBox(g, 0, 0, side * 0.55, 1.32, 0.1, 0.045, TEAK)
    for (let i = first; i < g.pos.length; i += 3) {
      const x = g.pos[i], y = g.pos[i + 1]
      g.pos[i] = 0.8 * x - 0.6 * y
      g.pos[i + 1] = 0.48 + 0.6 * x + 0.8 * y
    }
  }
  return toMesh(g, 'Teak crate')
}

/** Outer rim radius. The on-screen rudder slider is sized from this. */
export const WHEEL_RADIUS = 0.33

export interface HelmHardware {
  wheel: THREE.Vector3
  rudder: THREE.Vector3
  portScrew: THREE.Vector3
  starboardScrew: THREE.Vector3
}

let hardware: HelmHardware | null = null

/** Wheel hub, rudder stock and the two screws, in boat-local metres. */
export function helmHardware(): HelmHardware {
  if (hardware) return hardware
  const deckY = hullPoint(0.38, 1).y
  const y0 = deckY - 0.42
  const z0 = -3.15
  hardware = {
    wheel: new THREE.Vector3(0, y0 + 0.95, z0 + 0.97),
    rudder: new THREE.Vector3(0, -0.7, -5.15),
    portScrew: new THREE.Vector3(0.72, -0.72, -4.55),
    starboardScrew: new THREE.Vector3(-0.72, -0.72, -4.55),
  }
  return hardware
}

/** Wheel in the XY plane, hub at the origin, king spoke toward +y when amidships. */
export function buildWheel(hubRadius = 0.04): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  const n = 20
  const inner = 0.28
  const outer = WHEEL_RADIUS
  const z0 = -0.016
  const z1 = 0.016
  const ring = (r: number, z: number) => {
    const ids: number[] = []
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      ids.push(vert(g, Math.cos(a) * r, Math.sin(a) * r, z, METAL))
    }
    return ids
  }
  const outerFront = ring(outer, z1)
  const outerBack = ring(outer, z0)
  const innerFront = ring(inner, z1)
  const innerBack = ring(inner, z0)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    quad(g, outerBack[i], outerBack[j], outerFront[j], outerFront[i])
    quad(g, innerBack[j], innerBack[i], innerFront[i], innerFront[j])
    quad(g, outerFront[i], outerFront[j], innerFront[j], innerFront[i])
    quad(g, innerBack[i], innerBack[j], outerBack[j], outerBack[i])
  }
  addCylinderBetween(g, 0, 0, z0 - 0.01, 0, 0, z1 + 0.02, hubRadius, METAL_DARK, { sides: 16, capped: true })
  // King spoke up the page. The other two complete a three-spoke yacht wheel.
  const spokes: readonly (readonly [number, RGB])[] = [
    [Math.PI / 2, WOOD],
    [Math.PI / 2 + (2 * Math.PI) / 3, METAL],
    [Math.PI / 2 + (4 * Math.PI) / 3, METAL],
  ]
  for (const [a, color] of spokes) {
    // Bury both ends just inside the hub and rim.
    const x = Math.cos(a), y = Math.sin(a)
    const from = hubRadius - 0.01, to = inner + 0.01
    addCylinderBetween(g, x * from, y * from, 0, x * to, y * to, 0, 0.015, color)
  }
  return toMesh(g, 'wheel')
}

/** Blade along −z, stock at the origin, so a zero rotation is parallel with the hull. */
export function buildRudder(): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  const r = [
    vert(g, -0.035, 0.55, 0.02, BRONZE), vert(g, 0.035, 0.55, 0.02, BRONZE),
    vert(g, 0.035, 0.5, -0.98, BRONZE), vert(g, -0.035, 0.5, -0.98, BRONZE),
    vert(g, -0.025, -0.65, -0.12, BRONZE), vert(g, 0.025, -0.65, -0.12, BRONZE),
    vert(g, 0.025, -0.65, -1.08, BRONZE), vert(g, -0.025, -0.65, -1.08, BRONZE),
  ]
  quad(g, r[0], r[1], r[5], r[4])
  quad(g, r[3], r[7], r[6], r[2])
  quad(g, r[1], r[2], r[6], r[5])
  quad(g, r[3], r[0], r[4], r[7])
  quad(g, r[4], r[5], r[6], r[7])
  return toMesh(g, 'rudder', true)
}

/** Three-blade screw in the XY plane. Positive rotation is the port engine ahead. */
export function buildPropeller(): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  addCylinderBetween(g, 0, 0, -0.05, 0, 0, 0.07, 0.032, METAL_DARK)
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2
    addCylinderBetween(g, 0, 0, 0.01, Math.cos(a) * 0.16, Math.sin(a) * 0.16, 0.03, 0.018, METAL)
  }
  return toMesh(g, 'propeller', true)
}

export interface RigFrame {
  /** Gooseneck, and the pivot of the swinging boom. */
  boomX: number
  boomY: number
  boomZ: number
  boomLen: number
  /** Masthead, a little above the cap, for the wind vane. */
  vaneY: number
  vaneZ: number
}

/** Boom pivot and masthead, in boat-local metres. */
export function rigFrame(): RigFrame {
  const deckY = hullPoint(0.7, 1).y
  return {
    boomX: 0,
    boomY: deckY + BOOM_DROP,
    boomZ: MAST_Z,
    boomLen: BOOM_LEN,
    vaneY: deckY + MAST_H + 0.22,
    vaneZ: MAST_Z,
  }
}

/** Boom along −z, pivot at the origin, so a positive yaw swings it to starboard. */
export function buildBoom(): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  addCylinderBetween(g, 0, 0, -0.14, 0, 0, -(BOOM_LEN - 0.06), BOOM_R, METAL)
  addBox(g, 0, -0.036, -(BOOM_LEN - BOOM_END_INSET), 0.088, 0.12, 0.09, METAL)
  return toMesh(g, 'boom', true)
}

const MAIN_NU = 16
const MAIN_NV = 20
const MAIN_FOOT = BOOM_LEN - 0.4

// Narrow the head and follow the mast taper to clear the backstay.
function mainChord(v: number) {
  return MAIN_FOOT * (1 - 0.985 * v)
}

/** One double-sided sheet in boom space, so both faces follow the same folds. */
export function buildMainsail(): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  const luff = MAST_H - BOOM_DROP - 0.55
  for (let j = 0; j <= MAIN_NV; j++) {
    const v = j / MAIN_NV
    const chord = mainChord(v)
    for (let i = 0; i <= MAIN_NU; i++) {
      const u = i / MAIN_NU
      const color = i === MAIN_NU || (i + j) % 2 === 0 ? SAIL : SAIL_BAND
      const a = vert(g, 0, luff * v, -0.2 + 0.1 * v - chord * u, color)
      if (i < MAIN_NU && j < MAIN_NV) quad(g, a, a + 1, a + MAIN_NU + 2, a + MAIN_NU + 1)
    }
  }
  const mesh = toMesh(g, 'mainsail', true)
  // The cloth changes every frame when luffing. Bound the whole swing
  // in boom space so culling never depends on the first fold.
  mesh.geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(0, luff / 2, 0), Math.hypot(luff / 2, BOOM_LEN),
  )
  mesh.material.emissive = environment.sailFill
  mesh.visible = false
  return mesh
}

interface MainPose {
  camber: number
  flutter: number
  phase: number
}

/** The boom already carries the mesh. Only the cloth between its attachments moves. */
export function poseMainsail(
  mesh: THREE.Mesh,
  boom: number,
  hoist: number,
  flap: number,
  awa: number,
  aws: number,
  dt: number,
) {
  const h = Math.min(1, Math.max(0, hoist))
  mesh.visible = h > 0.02
  if (!mesh.visible) {
    mesh.userData.mainPose = undefined
    return
  }
  const sameHoist = mesh.scale.y === h
  mesh.scale.y = h

  // Pressure across the chord sets the tack, even with the boom amidships.
  const wind = Math.min(1, aws / 12)
  const camber = -Math.sign(Math.sin(awa - boom)) * (1 - flap) * smoothstep(0, 3, aws)
  const flutter = flap * Math.sqrt(wind)
  let pose = mesh.userData.mainPose as MainPose | undefined
  if (!pose) {
    pose = { camber, flutter, phase: 0 }
    mesh.userData.mainPose = pose
  } else {
    if (sameHoist && flutter === 0 && pose.flutter === 0 && pose.camber === camber) return
    // Let pressure build and release over a few frames, including through a tack.
    const k = 1 - Math.exp(-dt / 0.1)
    pose.camber += (camber - pose.camber) * k
    pose.flutter += (flutter - pose.flutter) * k
    if (Math.abs(camber - pose.camber) < 0.001) pose.camber = camber
    if (Math.abs(flutter - pose.flutter) < 0.001) pose.flutter = flutter
  }
  // Integrate the rate so a gust cannot jump the waves to a different phase.
  pose.phase += dt * (4 + 11 * wind)
  const phase = pose.phase
  const pos = mesh.geometry.attributes.position as THREE.BufferAttribute
  for (let j = 1; j < MAIN_NV; j++) {
    const v = j / MAIN_NV
    const span = h * Math.sin(Math.PI * v) * (1 - 0.25 * v)
    const segment = mainChord(v) / MAIN_NU
    const row = j * (MAIN_NU + 1)
    let z = pos.getZ(row)
    let lastX = 0
    const wave = phase + 4 * v + 0.6 * Math.sin(phase * 0.37 + 6 * v)
    for (let i = 1; i <= MAIN_NU; i++) {
      const u = i / MAIN_NU
      const draft = Math.sin(Math.PI * u) * (1.25 - 0.5 * u)
      let x = 0.36 * draft * pose.camber
      if (pose.flutter > 0) {
        // A shiver just behind the mast grows into broad slats at the free leech.
        // Use distance along the narrowing chord so crests travel aft together.
        const aft = i * segment / MAIN_FOOT
        const ripple = Math.sin(2.1 * phase - 21 * aft - 5 * v)
        const slat = Math.sin(wave - 10 * aft)
        x += pose.flutter * (0.25 * draft * (1 - u) * ripple + 0.65 * u * pose.flutter * slat)
      }
      // Keep the width of each strip of cloth. A fold takes up chord and
      // pulls the leech forward, especially when seen broadside.
      x *= span
      const dx = x - lastX
      z -= Math.sqrt(Math.max(0, segment * segment - dx * dx))
      pos.setX(row + i, x)
      pos.setZ(row + i, z)
      lastX = x
    }
  }
  pos.needsUpdate = true
  mesh.geometry.computeVertexNormals()
}

export interface JibFrame {
  tack: THREE.Vector3
  head: THREE.Vector3
  /** Clew with both sheets eased and the sail on the centreline. */
  clew: THREE.Vector3
}

/** Forestay triangle. The clew is swung around the stay by poseJib. */
export function jibFrame(): JibFrame {
  const deckY = hullPoint(0.7, 1).y
  const bow = hullPoint(0.985, 1)
  return {
    tack: new THREE.Vector3(0, bow.y + 0.38, bow.z - 0.28),
    head: new THREE.Vector3(0, deckY + MAST_H - 0.45, MAST_Z + 0.04),
    clew: new THREE.Vector3(0, deckY + 1.45, MAST_Z + 0.95),
  }
}

/** Mast track, pole length (about J) and masthead halyard exit. */
export function spinFrame() {
  const deckY = hullPoint(0.7, 1).y
  const mast = new THREE.Vector3(0, deckY + BOOM_DROP, MAST_Z + MAST_R)
  const head = new THREE.Vector3(0, deckY + MAST_H + 0.05, mast.z + 0.16)
  const liftExit = new THREE.Vector3(0, mast.y + 6.5, mast.z)
  const anchor = hullPoint(0.87, 1)
  const foredeck = new THREE.Vector3(0, anchor.y + 0.08, anchor.z)
  return { mast, head, liftExit, foredeck, reach: hullPoint(0.985, 1).z - mast.z - 0.12 }
}

// In hull space, cover the masthead, both tacks and the full pole
// swing. The headsails start with empty positions and the sheet
// instances move, so a first-frame bound would go stale.
export function rigBounds() {
  return new THREE.Sphere(new THREE.Vector3(0, 9, MAST_Z), 14)
}

interface ClothVert {
  u: number
  v: number
  skin: number
}

const JIB_NU = 5
const JIB_NV = 7

/** Bottom row of the posed cloth. Both jib sheets go to the leech. */
export function readClews(mesh: THREE.Mesh, spinnaker: boolean, port: THREE.Vector3, starboard: THREE.Vector3) {
  const pos = mesh.geometry.attributes.position
  port.fromBufferAttribute(pos, spinnaker ? 0 : JIB_NU)
  starboard.fromBufferAttribute(pos, JIB_NU)
}

/** Headsail cloth in boat space. poseJib moves the clew and rolls the sail onto the luff. */
function buildHeadsail(name: string, clothColor: RGB, band: RGB, fill: THREE.Color): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  const cloth: ClothVert[] = []
  const skins = [1, -1]
  for (const skin of skins) {
    for (let j = 0; j <= JIB_NV; j++) {
      for (let i = 0; i <= JIB_NU; i++) {
        const color = (i + j) % 2 === 0 ? clothColor : band
        vert(g, 0, 0, 0, color)
        cloth.push({ u: i / JIB_NU, v: j / JIB_NV, skin })
      }
    }
  }
  const stride = (JIB_NU + 1) * (JIB_NV + 1)
  for (let s = 0; s < skins.length; s++) {
    const base = s * stride
    for (let j = 0; j < JIB_NV; j++) {
      for (let i = 0; i < JIB_NU; i++) {
        const a = base + j * (JIB_NU + 1) + i
        const b = a + 1
        const c = a + (JIB_NU + 1) + 1
        const d = a + (JIB_NU + 1)
        if (s === 0) quad(g, a, b, c, d)
        else quad(g, a, d, c, b)
      }
    }
  }
  const mesh = toMesh(g, name, false)
  mesh.material.emissive = fill
  mesh.geometry.boundingSphere = rigBounds()
  mesh.userData.cloth = cloth
  return mesh
}

/** Jib cloth in boat space. poseJib moves the clew and rolls the sail onto the stay. */
export function buildJib(): THREE.Mesh {
  return buildHeadsail('jib', SAIL, SAIL_BAND, environment.sailFill)
}

/**
 * Spinnaker cloth. poseSpin blows it up into a balloon across the bow.
 * The emissive is red rather than cream, or the kite washes out to the same colour as the jib.
 */
export function buildSpin(): THREE.Mesh {
  return buildHeadsail('spinnaker', SPIN, SPIN_BAND, environment.spinFill)
}

const jibTack = new THREE.Vector3()
const jibHead = new THREE.Vector3()
const jibClew = new THREE.Vector3()
const jibAxis = new THREE.Vector3()
const jibSpin = new THREE.Quaternion()
const jibPoint = new THREE.Vector3()
const jibBelly = new THREE.Vector3()
const jibLuff = new THREE.Vector3()
const jibLeech = new THREE.Vector3()
const jibRel = new THREE.Vector3()

/**
 * Lay a headsail on its luff. `angle` is radians, positive to starboard.
 * `hoist` rolls the cloth out from the luff. `flap` slats the leech when the sail is luffing.
 * The pressure side determines the belly, even when the jib is backed.
 */
export function poseJib(
  mesh: THREE.Mesh,
  frame: JibFrame,
  angle: number,
  hoist: number,
  flap: number,
  time: number,
  awa: number,
) {
  const h = Math.min(1, Math.max(0, hoist))
  mesh.visible = h > 0.02
  if (h <= 0.02) return
  const camber = (0.22 + 0.23 * Math.abs(Math.sin(angle))) * Math.sign(Math.sin(awa - angle)) * (1 - flap)
  const prev = mesh.userData.jibPose as { angle: number; h: number; flap: number; camber: number } | undefined
  if (
    prev &&
    flap < 0.005 &&
    prev.flap < 0.005 &&
    Math.abs(prev.angle - angle) < 1e-4 &&
    Math.abs(prev.h - h) < 1e-4 &&
    Math.abs(prev.camber - camber) < 1e-4
  ) {
    return
  }
  if (prev) {
    prev.angle = angle
    prev.h = h
    prev.flap = flap
    prev.camber = camber
  } else {
    mesh.userData.jibPose = { angle, h, flap, camber }
  }
  const cloth = mesh.userData.cloth as ClothVert[]
  jibTack.copy(frame.tack)
  jibHead.copy(frame.head)
  jibAxis.subVectors(jibHead, jibTack)
  const stay = Math.max(jibAxis.length(), 1e-4)
  jibAxis.multiplyScalar(1 / stay)
  jibSpin.setFromAxisAngle(jibAxis, angle)
  jibClew.copy(frame.clew).sub(jibTack).applyQuaternion(jibSpin).add(jibTack)

  jibRel.subVectors(jibClew, jibTack)
  jibBelly.crossVectors(jibAxis, jibRel)
  if (jibBelly.lengthSq() < 1e-4) jibBelly.set(angle >= 0 ? -1 : 1, 0, 0)
  else jibBelly.normalize()

  const pos = mesh.geometry.attributes.position as THREE.BufferAttribute
  for (let k = 0; k < cloth.length; k++) {
    const { u, v, skin } = cloth[k]
    // Stop short of the head so the top row keeps a little width.
    const vv = v * 0.96
    jibLuff.lerpVectors(jibTack, jibHead, vv)
    jibLeech.lerpVectors(jibClew, jibHead, vv)
    jibPoint.lerpVectors(jibLuff, jibLeech, u * h)
    const draft = Math.sin(Math.PI * u) * Math.sin(Math.PI * v) * camber * h
    const wag = flap * u * h * (Math.sin(time * 9.2 + v * 4.1) * 0.16 + Math.sin(time * 17.4 + v * 2) * 0.07)
    jibPoint.addScaledVector(jibBelly, draft + skin * 0.012 + wag)
    pos.setXYZ(k, jibPoint.x, jibPoint.y, jibPoint.z)
  }
  pos.needsUpdate = true
  mesh.geometry.computeVertexNormals()
}

/** The foot curves around the outside of the forestay. The sock gathers
 * the cloth without shortening the pole or lifting its jaw up the mast. */
export function poseSpin(
  mesh: THREE.Mesh,
  frame: ReturnType<typeof spinFrame>,
  center: number,
  half: number,
  hoist: number,
  flap: number,
  time: number,
) {
  const h = Math.min(1, Math.max(0, hoist))
  mesh.visible = h > 0.02
  if (h <= 0.02) return
  const prev = mesh.userData.spinPose as { center: number; half: number; h: number; flap: number } | undefined
  if (
    prev &&
    flap < 0.005 &&
    prev.flap < 0.005 &&
    Math.abs(prev.center - center) < 1e-4 &&
    Math.abs(prev.half - half) < 1e-4 &&
    Math.abs(prev.h - h) < 1e-4
  ) {
    return
  }
  if (prev) {
    prev.center = center
    prev.half = half
    prev.h = h
    prev.flap = flap
  } else {
    mesh.userData.spinPose = { center, half, h, flap }
  }
  const cloth = mesh.userData.cloth as ClothVert[]
  const { mast, head, reach } = frame
  const pos = mesh.geometry.attributes.position as THREE.BufferAttribute
  const fullness = h * (1 - 0.85 * flap)
  for (let k = 0; k < cloth.length; k++) {
    const { u, v, skin } = cloth[k]
    const edge = Math.sin(Math.PI * u)
    const belly = edge * Math.sin(Math.PI * v)
    const wag = flap * belly * Math.sin(time * 6.4 + v * 3.2) * 0.28
    // Depower from the luff while keeping the loaded corners on their lines.
    const spread = (1 - (1 - h) * Math.min(1, 4 * v)) * (1 - flap * 0.7 * Math.sin(Math.PI * v))
    const angle = (center + (2 * u - 1) * half) * spread
    const radius = (1 - v) * (reach + edge * 1.45 * fullness)
      + belly * 1.6 * fullness + wag + skin * 0.015 * belly
    const y = mast.y + v * (head.y - mast.y) + edge * (1 - v) * 0.32
    pos.setXYZ(k, -Math.sin(angle) * radius, y, mast.z + v * (head.z - mast.z) + Math.cos(angle) * radius)
  }
  pos.needsUpdate = true
  mesh.geometry.computeVertexNormals()
}

/** Arrow along +z. Rotated by the apparent-wind angle, the head points into the wind. */
export function buildVane(): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  addCylinderBetween(g, 0, 0, -0.55, 0, 0, 0.62, 0.028, VANE)
  const tip = vert(g, 0, 0, 0.92, VANE)
  const a = vert(g, 0.1, 0.03, 0.52, VANE)
  const b = vert(g, -0.1, 0.03, 0.52, VANE)
  const c = vert(g, 0, -0.06, 0.52, VANE)
  tri(g, tip, a, b)
  tri(g, tip, b, c)
  tri(g, tip, c, a)
  tri(g, a, c, b)
  return toMesh(g, 'vane', true)
}

export function buildSailboat(): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  addHull(g)
  addDeck(g)
  addCabin(g)
  addCockpit(g)
  addKeel(g)
  addRig(g)
  addSheetHardware(g)
  // The legs are fixed to the hull. Only the propellers need their own draws.
  const { portScrew, starboardScrew } = helmHardware()
  for (const { x, y, z } of [portScrew, starboardScrew]) {
    addCylinderBetween(g, x, y, z, x, y + 0.4, z + 0.06, 0.022, METAL_DARK)
  }
  addRails(g)
  return toMesh(g)
}

/** Full radius. The centreline sits inside the skin, so only a shallow bulge is visible. */
const FENDER_RADIUS = 0.15
/** How far that bulge stands off the topsides. Just past the hull's stand-off, so a dock clips the outer face. */
const FENDER_STICK = 0.11
const FENDER_WHITE: RGB = [0.94, 0.95, 0.93]
const FENDER_NAVY: RGB = [0.13, 0.24, 0.42]
const FENDER_ROPE: RGB = [0.45, 0.32, 0.2]

interface FenderRing {
  x: number
  y: number
  z: number
  rad: number
  color: RGB
}

/** Station nearest a height. y rises from the keel to the sheer, so a short scan is enough. */
function hullAtY(u: number, y: number) {
  let best = hullPoint(u, 0.7)
  let err = Infinity
  for (let j = 0; j <= 36; j++) {
    const p = hullPoint(u, j / 36)
    const d = Math.abs(p.y - y)
    if (d < err) {
      err = d
      best = p
    }
  }
  return best
}

/** Horizontal slices along a spine. End slices taper so the fender reads as a hung cylinder, not a pipe. */
function addFenderAlong(g: Geo, rings: readonly FenderRing[]) {
  const sides = 12
  const built = rings.map((ring) => {
    const ids: number[] = []
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2
      ids.push(vert(g, ring.x + Math.cos(a) * ring.rad, ring.y, ring.z + Math.sin(a) * ring.rad, ring.color))
    }
    return ids
  })
  for (let k = 0; k < built.length - 1; k++) {
    const lower = built[k]
    const upper = built[k + 1]
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides
      quad(g, lower[i], upper[i], upper[j], lower[j])
    }
  }
  const first = rings[0]
  const last = rings[rings.length - 1]
  const bottom = vert(g, first.x, first.y, first.z, FENDER_WHITE)
  const top = vert(g, last.x, last.y, last.z, FENDER_WHITE)
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides
    tri(g, bottom, built[0][j], built[0][i])
    tri(g, top, built[built.length - 1][i], built[built.length - 1][j])
  }
}

function fenderRings(n: number, at: (t: number) => { x: number; y: number; z: number }) {
  const rings: FenderRing[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const end = i === 0 || i === n
    const shoulder = i === 1 || i === n - 1
    const rad = end ? FENDER_RADIUS * 0.28 : shoulder ? FENDER_RADIUS * 0.88 : FENDER_RADIUS
    const color = t > 0.4 && t < 0.62 ? FENDER_NAVY : FENDER_WHITE
    rings.push({ ...at(t), rad, color })
  }
  return rings
}

function addSideFender(g: Geo, u: number, side: 1 | -1) {
  const sheer = hullPoint(u, 1)
  const y1 = sheer.y - 0.12
  const y0 = Math.max(0.2, y1 - 1.02)
  // Spine follows the topside, so the flare does not leave the lower half standing off the hull.
  const rings = fenderRings(8, (t) => {
    const y = y0 + (y1 - y0) * t
    const p = hullAtY(u, y)
    return { x: side * (p.x + FENDER_STICK - FENDER_RADIUS), y, z: p.z }
  })
  addFenderAlong(g, rings)
  const top = rings[rings.length - 1]
  const railX = side * (sheer.x - 0.03)
  addCylinderBetween(g, railX, sheer.y + RAIL_H * 0.82, top.z, top.x, top.y, top.z, 0.012, FENDER_ROPE)
}

function addSternFender(g: Geo, side: 1 | -1) {
  const sheer = hullPoint(0, 1)
  const y1 = sheer.y - 0.16
  const y0 = Math.max(0.22, y1 - 0.92)
  const x = side * 0.52
  // The transom is the u = 0 station. The fender leans with it and clears it by FENDER_STICK.
  const rings = fenderRings(8, (t) => {
    const y = y0 + (y1 - y0) * t
    const face = hullAtY(0, y)
    return { x, y, z: face.z - FENDER_STICK + FENDER_RADIUS }
  })
  addFenderAlong(g, rings)
  const top = rings[rings.length - 1]
  addCylinderBetween(g, side * 0.7, sheer.y + 0.65, sheer.z, top.x, top.y, top.z, 0.012, FENDER_ROPE)
}

/**
 * Fenders for a boat lying in a harbor. Drawn only. boatShape never samples
 * them, so the hull still stops on its own skin and a dock covers the small
 * bulge, which is what makes the fenders look squeezed.
 */
export function buildFenders(): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  for (const u of [0.34, 0.5, 0.66]) {
    addSideFender(g, u, 1)
    addSideFender(g, u, -1)
  }
  addSternFender(g, 1)
  addSternFender(g, -1)
  return toMesh(g, 'fenders')
}

export interface Spar {
  x0: number
  y0: number
  z0: number
  x1: number
  y1: number
  z1: number
  r: number
}

export interface HullSlice {
  y0: number
  y1: number
  /** CCW convex outline in local xz, packed x,z,x,z… */
  xz: Float32Array
}

/**
 * Solid outline of the hull, cabin and rails, plus the mast, boom and spreaders.
 * The collision boom stays on the centreline; the drawn boom swings with the sheet.
 * Standing wire is left out: a filled triangle between the shrouds would stop the
 * boat in empty air, and the wire itself is under 2 cm.
 */
export interface BoatShape {
  slices: HullSlice[]
  /** Shore samples, local xyz. Topsides, plus the keel so the fin cannot pass through the bottom. */
  skin: Float32Array
  skinMinY: number
  /** Farthest solid point from the origin, in the xz plane. */
  radius: number
  spars: Spar[]
}

interface Pt { x: number; y: number; z: number }

const SKIN_Y = -0.02
const SLICE_H = 0.25

function pushSkin(pts: Pt[], x: number, y: number, z: number) {
  if (y < SKIN_Y) return
  pts.push({ x, y, z })
}

/**
 * Samples of the fin and bulb. The sole is filled in, not just the corners, so a
 * rising bottom cannot pass between two points on the keel.
 */
function keelPoints(): Pt[] {
  const pts: Pt[] = []
  const put = (x: number, y: number, z: number) => { pts.push({ x, y, z }) }
  const fin = KEEL_FIN
  const along = (z0: number, z1: number, y: number, half: number, n: number) => {
    for (let i = 0; i <= n; i++) {
      const z = z0 + ((z1 - z0) * i) / n
      put(half, y, z)
      put(-half, y, z)
    }
  }
  along(fin.aft, fin.fore, fin.top, fin.topHalf, 5)
  along(fin.footAft, fin.footFore, fin.foot, fin.footHalf, 4)
  for (const [zTop, zFoot] of [[fin.fore, fin.footFore], [fin.aft, fin.footAft]] as const) {
    for (let i = 1; i < 3; i++) {
      const t = i / 3
      const y = fin.top + (fin.foot - fin.top) * t
      const z = zTop + (zFoot - zTop) * t
      const half = fin.topHalf + (fin.footHalf - fin.topHalf) * t
      put(half, y, z)
      put(-half, y, z)
    }
  }
  const bulb = KEEL_BULB
  const sole = bulb.y - bulb.height / 2
  const crown = bulb.y + bulb.height / 2
  const hx = bulb.width / 2
  const hz = bulb.length / 2
  const z0 = bulb.z - hz
  const z1 = bulb.z + hz
  for (let i = 0; i <= 6; i++) {
    const z = z0 + ((z1 - z0) * i) / 6
    for (const x of [-hx, 0, hx]) put(x, sole, z)
  }
  for (const y of [sole, crown]) {
    for (const x of [-hx, hx]) {
      put(x, y, z0)
      put(x, y, z1)
    }
  }
  return pts
}

/** Above-water samples of the solid boat. Mirrors the loft, cabin and rails. */
function solidPoints(): Pt[] {
  const pts: Pt[] = []
  const U = 36
  const V = 14
  for (let i = 0; i <= U; i++) {
    const u = i / U
    for (let j = 0; j <= V; j++) {
      const p = hullPoint(u, j / V)
      pushSkin(pts, p.x, p.y, p.z)
      if (p.x >= 0.015) pushSkin(pts, -p.x, p.y, p.z)
    }
    const sheer = hullPoint(u, 1)
    // Toe rail and stanchion tops sit just outside and above the sheer.
    for (const s of [1, -1]) {
      const x = s * (sheer.x + 0.035)
      pushSkin(pts, x, sheer.y + 0.07, sheer.z)
      pushSkin(pts, s * (sheer.x - 0.02), sheer.y + RAIL_H, sheer.z)
    }
  }
  const deckY = hullPoint(0.62, 1).y
  const y0 = deckY + 0.02
  const y1 = deckY + CABIN_H
  const cabin: [number, number, number][] = [
    [CABIN_X, y0, CABIN_Z_BACK], [CABIN_X, y0, CABIN_Z_FRONT],
    [CABIN_X, y1, CABIN_Z_BACK], [CABIN_X, y1, CABIN_SLOPE_Z],
    [CABIN_X * 0.72, y0 + 0.15, CABIN_Z_FRONT + 0.05],
  ]
  for (const [x, y, z] of cabin) {
    pushSkin(pts, x, y, z)
    pushSkin(pts, -x, y, z)
  }
  const bow = hullPoint(0.97, 1)
  pushSkin(pts, 0, bow.y + 0.72, bow.z + 0.15)
  pushSkin(pts, 0.28, bow.y + 0.7, bow.z - 0.15)
  pushSkin(pts, -0.28, bow.y + 0.7, bow.z - 0.15)
  const stern = hullPoint(0.03, 1)
  pushSkin(pts, 0.7, stern.y + 0.65, stern.z)
  pushSkin(pts, -0.7, stern.y + 0.65, stern.z)
  return pts
}

function cross(ox: number, oz: number, ax: number, az: number, bx: number, bz: number) {
  return (ax - ox) * (bz - oz) - (az - oz) * (bx - ox)
}

export function convexXz(pts: Pt[]): Float32Array {
  const uniq: Pt[] = []
  const sorted = pts.slice().sort((a, b) => a.x - b.x || a.z - b.z)
  for (const p of sorted) {
    const last = uniq[uniq.length - 1]
    if (last && Math.abs(last.x - p.x) < 1e-3 && Math.abs(last.z - p.z) < 1e-3) continue
    uniq.push(p)
  }
  if (uniq.length < 3) return new Float32Array()
  const lower: Pt[] = []
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2].x, lower[lower.length - 2].z, lower[lower.length - 1].x, lower[lower.length - 1].z, p.x, p.z) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: Pt[] = []
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2].x, upper[upper.length - 2].z, upper[upper.length - 1].x, upper[upper.length - 1].z, p.x, p.z) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  const hull = lower.concat(upper)
  const out = new Float32Array(hull.length * 2)
  hull.forEach((p, i) => { out[i * 2] = p.x; out[i * 2 + 1] = p.z })
  return out
}

let cachedShape: BoatShape | null = null

/** Built once. The mesh never changes, so the outline can be reused for every quality level. */
export function boatShape(): BoatShape {
  if (cachedShape) return cachedShape
  const pts = solidPoints()
  const keel = keelPoints()
  let minY = Infinity
  let maxY = -Infinity
  let radius = 0
  const skin = new Float32Array((pts.length + keel.length) * 3)
  const write = (p: Pt, i: number) => {
    skin[i * 3] = p.x
    skin[i * 3 + 1] = p.y
    skin[i * 3 + 2] = p.z
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
    radius = Math.max(radius, Math.hypot(p.x, p.z))
  }
  pts.forEach(write)
  keel.forEach((p, i) => write(p, pts.length + i))
  const slices: HullSlice[] = []
  const yStart = SKIN_Y
  for (let y = yStart; y < maxY + 1e-3; y += SLICE_H) {
    const band = pts.filter((p) => p.y >= y && p.y < y + SLICE_H)
    const xz = convexXz(band)
    if (xz.length >= 6) slices.push({ y0: y, y1: y + SLICE_H, xz })
  }
  const deckY = hullPoint(0.7, 1).y
  const boomY = deckY + BOOM_DROP
  const spars: Spar[] = [
    { x0: 0, y0: deckY, z0: MAST_Z, x1: 0, y1: deckY + MAST_H, z1: MAST_Z, r: MAST_R },
    { x0: 0, y0: boomY, z0: MAST_Z, x1: 0, y1: boomY, z1: MAST_Z - BOOM_LEN, r: BOOM_R },
  ]
  for (const [t, reach] of SPREADERS) {
    const y = deckY + MAST_H * t
    spars.push({ x0: -reach, y0: y, z0: MAST_Z, x1: reach, y1: y, z1: MAST_Z, r: 0.03 })
    radius = Math.max(radius, Math.hypot(reach, MAST_Z))
  }
  cachedShape = { slices, skin, skinMinY: minY, radius, spars }
  return cachedShape
}
