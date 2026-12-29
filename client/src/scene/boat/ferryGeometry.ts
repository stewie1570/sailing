import * as THREE from 'three'
import { addBox, addCylinderBetween, quad, toMesh, vert, type Geo, type RGB } from './meshParts'
import type { BoatShape, HullSlice } from './geometry'
import { FERRY_BEAM, FERRY_LOA } from './vessel'
import { POD_Z } from './ferryDynamics'

export { POD_Z }

/**
 * A double-ended vehicle ferry. Blue hull, white wheelhouse offset to port
 * so a vehicle lane runs to starboard, ramps at both ends, one azimuth pod
 * under each end. Local space matches the sloop: +z bow, +x port, y = 0 at
 * the waterline. The hull is one Lambert mesh. Each pod is its own mesh so
 * the lever can yaw it and the screw can spin.
 *
 * The collision outline is a handful of boxes. A ferry this shape does not
 * need the sloop's dense loft, and a remote helm only tests this outline
 * against the pose it was sent.
 */

const HALF = FERRY_LOA / 2 - 1.4
const BEAM = FERRY_BEAM / 2 - 0.15
const DECK = 2.12
// The parallel sides end three hull sections in from either end.
const SECTIONS = 16
const END_SECTIONS = 3
const STRAIGHT = HALF * (1 - 2 * END_SECTIONS / SECTIONS)

export const FERRY_HALF_LEN = HALF
export const FERRY_HALF_BEAM = BEAM
export const FERRY_DECK_Y = DECK

/** Wheelhouse, a little inboard of the port rail. Smaller than the first cut. */
const HOUSE = {
  x0: 0.55,
  x1: 4.65,
  z0: -4.9,
  z1: 6.05,
  y0: DECK + 0.02,
  y1: DECK + 2.62,
}

/** Seated eye in the wheelhouse, mid-window, looking along the ship. */
export const BRIDGE_EYE = { x: 2.55, y: HOUSE.y0 + 1.2, z: 0.3 }

/** Middle of the three cars on the open lane, clear of the wheelhouse. */
export const FERRY_CARGO = { x: -2.4, y: DECK + 0.02, z: -2 }

const BLUE: RGB = [0.035, 0.27, 0.51]
const BLUE_DARK: RGB = [0.018, 0.065, 0.12]
const WHITE: RGB = [0.93, 0.94, 0.95]
const DECK_GREY: RGB = [0.55, 0.57, 0.6]
const WINDOW: RGB = [0.012, 0.037, 0.06]
const RAIL: RGB = [0.86, 0.88, 0.9]
const RED: RGB = [1, 0.095, 0.014]
const YELLOW: RGB = [0.9, 0.74, 0.16]
const LANE: RGB = [1, 0.67, 0.06]
const METAL: RGB = [0.28, 0.3, 0.33]
const METAL_DARK: RGB = [0.045, 0.055, 0.065]

function smoothstep(e0: number, e1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

// Half-width and rise as fractions of each section. A broad flat floor
// turns through two chines into the flared sides under the vehicle deck.
const SECTION = [
  [0, 0], [0.52, 0], [0.76, 0.12], [0.91, 0.33],
  [0.97, 0.57], [0.99, 0.8], [1, 1],
]
const DECK_EDGE = SECTION.length - 1
const POD_FLAT = -0.35

/** u = 0 at the stern, 1 at the bow. */
function hullPoint(u: number, level: number) {
  const z = -HALF + u * 2 * HALF
  const zAbs = Math.abs(z)
  const taper = 1 - 0.34 * smoothstep(STRAIGHT, HALF, zAbs)
  // Bring the floor up before each mounting plate so the inboard
  // blade tip clears it even when the pod points back towards midships.
  const bottom = -1.48 + (POD_FLAT + 1.48) * smoothstep(POD_Z / 2, POD_Z, zAbs)
  const sheer = DECK + 0.28 * smoothstep(16, HALF, zAbs)
  const [shape, rise] = SECTION[level]
  const y = bottom + (sheer - bottom) * rise
  return { x: BEAM * taper * shape, y, z }
}

function hullColor(y: number): RGB {
  if (y < 0.08) return BLUE_DARK
  if (y < 1.15) return BLUE
  return WHITE
}

function addHull(g: Geo) {
  const U = SECTIONS
  const V = DECK_EDGE
  const grid: number[][] = []
  for (let i = 0; i <= U; i++) {
    const row: number[] = []
    const u = i / U
    for (let j = 0; j <= V; j++) {
      const p = hullPoint(u, j)
      row.push(vert(g, p.x, p.y, p.z, hullColor(p.y)))
    }
    grid.push(row)
  }
  const port: number[][] = []
  for (let i = 0; i <= U; i++) {
    const row: number[] = []
    const u = i / U
    for (let j = 0; j <= V; j++) {
      const p = hullPoint(u, j)
      row.push(vert(g, -p.x, p.y, p.z, hullColor(p.y)))
    }
    port.push(row)
  }
  for (let i = 0; i < U; i++) {
    for (let j = 0; j < V; j++) {
      // +x is port, so that side faces +x. The mirror faces −x.
      quad(g, grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j])
      quad(g, port[i][j], port[i + 1][j], port[i + 1][j + 1], port[i][j + 1])
    }
  }
  // Stern face (−z) and bow face (+z). The first section segment is flat.
  for (let j = 1; j < V; j++) {
    quad(g, port[0][j], port[0][j + 1], grid[0][j + 1], grid[0][j])
    quad(g, grid[U][j], grid[U][j + 1], port[U][j + 1], port[U][j])
  }
}

/**
 * One vehicle deck. The strips used to sit on the higher of their two edges,
 * so where the gunwale rises the plates stepped apart and the lake showed
 * through. Shared corners at one height make a single plate.
 */
function addDeck(g: Geo) {
  const U = SECTIONS
  const deckY = DECK + 0.02
  const edge: { x: number; y: number; z: number }[] = []
  for (let i = 0; i <= U; i++) edge.push(hullPoint(i / U, DECK_EDGE))

  // Lay the lane and its paint flush in the straight section. Overlaid
  // faces flicker on shallow views and put the cars below the road.
  const point = (x: number, z: number, color: RGB) => vert(g, x, deckY, z, color)
  const lane = FERRY_CARGO.x
  const strip = (left: number, right: number, color: RGB) => {
    quad(g, point(left, -STRAIGHT, color), point(left, STRAIGHT, color),
      point(right, STRAIGHT, color), point(right, -STRAIGHT, color))
  }
  strip(-BEAM, lane - 1.88, DECK_GREY)
  strip(lane - 1.88, lane - 1.72, LANE)
  strip(lane - 1.72, lane + 1.72, METAL)
  strip(lane + 1.72, lane + 1.88, LANE)
  strip(lane + 1.88, BEAM, DECK_GREY)

  for (const end of [edge.slice(0, END_SECTIONS + 1), edge.slice(-END_SECTIONS - 1)]) {
    for (let i = 0; i < END_SECTIONS; i++) {
      const a = end[i], b = end[i + 1]
      quad(g, point(-a.x, a.z, DECK_GREY), point(-b.x, b.z, DECK_GREY),
        point(b.x, b.z, DECK_GREY), point(a.x, a.z, DECK_GREY))
    }
    addGunwaleLip(g, end, deckY)
  }
}

/** Close the wedge where the bow and stern gunwales rise above the plate. */
function addGunwaleLip(g: Geo, edge: { x: number; y: number; z: number }[], deckY: number) {
  for (const side of [1, -1]) {
    const low: number[] = []
    const high: number[] = []
    for (const p of edge) {
      low.push(vert(g, side * p.x, deckY, p.z, WHITE))
      high.push(vert(g, side * p.x, Math.max(p.y, deckY), p.z, WHITE))
    }
    for (let i = 0; i < low.length - 1; i++) {
      quad(g, low[i], low[i + 1], high[i + 1], high[i])
      quad(g, low[i], high[i], high[i + 1], low[i + 1])
    }
  }
}

/** Loading plates with painted curbs and transverse traction strips. */
function addRamps(g: Geo) {
  for (const end of [1, -1]) {
    const plate = (left: number, right: number, start: number, stop: number, color: RGB) => {
      const point = (x: number, t: number) => {
        const y = DECK + 0.12 - 0.38 * t
        return vert(g, x * (1 - 0.08 * t), y, end * (HALF - 0.45 + 2 * t), color)
      }
      const a = point(left, start), b = point(right, start)
      const c = point(right, stop), d = point(left, stop)
      if (end > 0) quad(g, a, d, c, b)
      else quad(g, a, b, c, d)
    }
    for (const side of [-1, 1]) plate(side * 4.8 - 0.16, side * 4.8 + 0.16, 0, 1, YELLOW)
    for (let i = 0; i < 7; i++) {
      plate(-4.64, 4.64, i / 7, (i + 1) / 7, i % 2 ? METAL_DARK : METAL)
    }
  }
}

/** Flat reflective bands on an open ring, with no transparent material. */
function addLifebuoy(g: Geo, x: number, y: number, z: number, side: number) {
  const point = (i: number, r: number, color: RGB) => {
    const a = (i - 0.5) * Math.PI / 6
    return vert(g, x, y + r * Math.cos(a), z + side * r * Math.sin(a), color)
  }
  for (let i = 0; i < 12; i += 3) {
    quad(g, point(i, 0.23, WHITE), point(i, 0.42, WHITE),
      point(i + 1, 0.42, WHITE), point(i + 1, 0.23, WHITE))
    const inner = point(i + 2, 0.23, RED), outer = point(i + 2, 0.42, RED)
    quad(g, point(i + 1, 0.23, RED), point(i + 1, 0.42, RED), outer, inner)
    quad(g, inner, outer, point(i + 3, 0.42, RED), point(i + 3, 0.23, RED))
  }
}

/**
 * A solid cabin. Faces point outward, and the glass is painted on the
 * outside, so the room has no interior and you cannot see in.
 */
function addHouse(g: Geo) {
  const { x0, x1, z0, z1, y0, y1 } = HOUSE
  const cx = (x0 + x1) / 2
  const cz = (z0 + z1) / 2
  addBox(g, cx, (y0 + y1) / 2, cz, x1 - x0, y1 - y0, z1 - z0, WHITE)
  addBox(g, cx, y0 + 0.28, cz, x1 - x0 + 0.08, 0.56, z1 - z0 + 0.08, BLUE)
  // A sky tint along the upper glass edge reads as a reflection in the same draw.
  const sky: RGB = [0.12, 0.32, 0.42]
  const windows = (x: number, z: number, dx: number, dz: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const a = (i + 0.055) / count, b = (i + 0.945) / count
      quad(g,
        vert(g, x + dx * a, y0 + 0.92, z + dz * a, WINDOW),
        vert(g, x + dx * b, y0 + 0.92, z + dz * b, WINDOW),
        vert(g, x + dx * b, y0 + 2.16, z + dz * b, sky),
        vert(g, x + dx * a, y0 + 2.16, z + dz * a, sky))
    }
  }
  for (const end of [1, -1]) {
    windows(cx - end * 1.84, end > 0 ? z1 + 0.045 : z0 - 0.045, end * 3.68, 0, 3)
    const start = end > 0 ? z1 - 0.2 : z0 + 3.8
    windows(x1 + 0.045, start, 0, -3.6, 3)
    windows(x0 - 0.045, start - 3.6, 0, 3.6, 3)
  }
  addBox(g, x0 - 0.04, y0 + 1.06, cz, 0.12, 2.12, 1.05, METAL_DARK)
  addLifebuoy(g, x1 + 0.08, y0 + 1.36, cz, 1)
  addBox(g, cx, y1 - 0.08, cz, x1 - x0 + 0.22, 0.16, z1 - z0 + 0.36, BLUE)
  addBox(g, cx, y1 + 0.06, cz, x1 - x0 + 0.42, 0.1, z1 - z0 + 0.55, WHITE)
  addCylinderBetween(g, 3.15, y1 + 0.12, -1.4, 3.15, y1 + 0.85, -1.4, 0.06, METAL, { sides: 4 })
  addCylinderBetween(g, 3.15, y1 + 0.82, -1.4, 3.15, y1 + 1.05, -1.4, 0.38, WHITE)
  addCylinderBetween(g, 1.7, y1 + 0.1, -3.2, 1.7, y1 + 1.55, -3.2, 0.16, METAL_DARK)
  addCylinderBetween(g, 2.5, y1 + 0.12, 1.6, 2.5, y1 + 2.7, 1.6, 0.07, METAL, { sides: 4 })
  addCylinderBetween(g, 2.05, y1 + 0.14, 3.4, 2.05, y1 + 1.7, 3.4, 0.03, METAL_DARK, { sides: 4 })
  addBox(g, 2.5, y1 + 1.92, 1.6, 2.2, 0.11, 0.14, WHITE)
  addBox(g, 2.5, y1 + 2.1, 1.6, 0.72, 0.24, 0.4, METAL_DARK)
}

function addDressing(g: Geo) {
  // Rubber rubbing strakes along the parallel sides.
  for (const side of [-1, 1]) {
    addBox(g, side * (BEAM - 0.07), 1.52, 0, 0.24, 0.32, 2 * STRAIGHT, METAL_DARK)
  }
  for (const z of [-12, 0, 12]) {
    addCylinderBetween(g, -4.9, DECK, z, -4.9, DECK + 0.5, z, 0.16, METAL_DARK, { sides: 5 })
    addBox(g, -4.9, DECK + 0.52, z, 0.45, 0.1, 0.45, YELLOW)
  }
}

const RAIL_POSTS = [-15, -11, -7, -3, 1, 5, 9, 13]

function railPost(z: number) {
  const p = hullPoint((z + HALF) / (2 * HALF), DECK_EDGE)
  return { x: p.x - 0.12, y: p.y + 0.02, z }
}

/** Leads on the end posts of each rail, clear of both loading ramps. */
export const FERRY_MOORING_LEADS = [RAIL_POSTS[0], RAIL_POSTS[RAIL_POSTS.length - 1]].flatMap((z) => {
  const p = railPost(z)
  return [1, -1].map((side) => new THREE.Vector3(side * p.x, p.y + 0.85, z))
})

// The stern lamp sits on the aft rail post, clear of the loading ramp.
const fore = railPost(13)
const aft = railPost(-15)
export const FERRY_LIGHTS = {
  port: new THREE.Vector3(fore.x, fore.y + 1.15, fore.z),
  stern: new THREE.Vector3(aft.x, aft.y + 1.15, aft.z),
  mast: new THREE.Vector3(2.5, HOUSE.y1 + 2.8, 1.6),
}

function addPilotLadder(g: Geo, side: number) {
  const x = side * FERRY_BEAM / 2
  const top = DECK + 1.07
  for (const z of [-0.55, 0.55]) {
    addBox(g, x, top / 2, z, 0.14, top, 0.14, LANE)
    addBox(g, side * BEAM, DECK, z, 0.4, 0.12, 0.14, LANE)
  }
  for (let i = 1; i <= 7; i++) addBox(g, x, i * DECK / 7, 0, 0.15, 0.1, 1.1, LANE)
}

function addRails(g: Geo, pilotLadders: boolean) {
  for (const side of [1, -1]) {
    for (const z of RAIL_POSTS) {
      const p = railPost(z)
      const x = side * p.x
      addCylinderBetween(g, x, p.y, z, x, p.y + 1.05, z, 0.06, RAIL, { sides: 4 })
    }
    // Span the straight run in one piece, following the taper at the stern.
    for (const height of [0.52, 1.05]) {
      const bend = railPost(RAIL_POSTS[1])
      const y = bend.y + height
      addCylinderBetween(g, side * aft.x, y, aft.z, side * bend.x, y, bend.z, 0.045, RAIL, { sides: 4 })
      if (pilotLadders) {
        const x = side * FERRY_BEAM / 2
        addCylinderBetween(g, side * bend.x, y, bend.z, x, y, -0.55, 0.045, RAIL, { sides: 4 })
        addCylinderBetween(g, x, y, 0.55, side * fore.x, y, fore.z, 0.045, RAIL, { sides: 4 })
      } else {
        addCylinderBetween(g, side * bend.x, y, bend.z, side * fore.x, y, fore.z, 0.045, RAIL, { sides: 4 })
      }
    }
    if (pilotLadders) addPilotLadder(g, side)
    addLifebuoy(g, side * BEAM, DECK + 0.65, -7, side)
  }
}

function addFender(g: Geo) {
  // The yellow quarter fender in the reference, hung at the starboard stern.
  addCylinderBetween(g, -4.6, 0.7, -HALF + 1.3, -4.6, 1.7, -HALF + 0.7, 0.42, YELLOW)
}

function addPodMounts(g: Geo) {
  for (const z of [POD_Z, -POD_Z]) {
    addCylinderBetween(g, 0, POD_FLAT + 0.05, z, 0, POD_FLAT - 0.16, z, 0.39, METAL_DARK, { sides: 10, capped: true })
  }
}

/** Only the player's ferry needs to hide its wheelhouse for the chair view. */
export function buildFerry({ pilotLadders = false, wheelhouse = false } = {}): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  addHull(g)
  addDeck(g)
  addRamps(g)
  addDressing(g)
  addRails(g, pilotLadders)
  addFender(g)
  addPodMounts(g)
  if (wheelhouse) addHouse(g)
  return toMesh(g, 'ferry')
}

/** The cabin, drawn only from the outside. The chair view leaves it off. */
export function buildWheelhouse(): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  addHouse(g)
  return toMesh(g, 'wheelhouse')
}

/** Shaft height keeps the swept blades inside the existing 1.7 m draft. */
export const POD_Y = -1.16

/** Nacelle along +z, so a yaw of azimuth + π aims the screw opposite the push. */
export function buildPod(): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  // Taper from the nose to the shaft, leaving the screw plane at +1.05 clear.
  const sides = 8
  const nose = vert(g, 0, 0, -1, METAL)
  let ring: number[] = []
  for (const [z, radius] of [[-0.84, 0.2], [-0.48, 0.31], [0.4, 0.31], [0.8, 0.15], [0.96, 0.08]]) {
    const next = Array.from({ length: sides }, (_, i) => {
      const a = i * 2 * Math.PI / sides
      return vert(g, radius * Math.cos(a), radius * Math.sin(a), z, METAL)
    })
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides
      if (ring.length) quad(g, ring[i], ring[j], next[j], next[i])
      else g.idx.push(nose, next[j], next[i])
    }
    ring = next
  }
  for (let i = 1; i < sides - 1; i++) g.idx.push(ring[0], ring[i], ring[i + 1])

  // Steering column turns with the nacelle inside the fixed mounting plate.
  addCylinderBetween(g, 0, 0.18, 0, 0, POD_FLAT - POD_Y - 0.08, 0, 0.2, BLUE_DARK, { sides, capped: true })
  return toMesh(g, 'pod')
}

/** Four solid, pitched blades around a bronze hub. Positive spin is ahead thrust. */
export function buildPodScrew(): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  const bronze: RGB = [0.72, 0.47, 0.19]
  addCylinderBetween(g, 0, 0, -0.13, 0, 0, 0.15, 0.115, bronze, { sides: 8, capped: true })
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2
    const c = Math.cos(a), s = Math.sin(a)
    // Sweep the tip back and pitch the blade across its width.
    const face = (z: number) => [
      [0.07, -0.05], [0.44, -0.09], [0.52, 0.06], [0.42, 0.17], [0.07, 0.05],
    ].map(([x, y]) => vert(g, x * c - y * s, x * s + y * c, z + y * 0.5, bronze))
    const front = face(0.02)
    const back = face(-0.02)
    for (let j = 0; j < front.length; j++) {
      const k = (j + 1) % front.length
      quad(g, back[j], back[k], front[k], front[j])
    }
    for (let j = 1; j < front.length - 1; j++) {
      g.idx.push(front[0], front[j], front[j + 1], back[0], back[j + 1], back[j])
    }
  }
  return toMesh(g, 'pod-screw')
}

function rect(halfX: number, halfZ: number): Float32Array {
  return new Float32Array([
    -halfX, -halfZ,
    halfX, -halfZ,
    halfX, halfZ,
    -halfX, halfZ,
  ])
}

let cached: BoatShape | null = null

/**
 * Four bands: the bottom (including the pods, which sit inside the footprint),
 * the topsides, the rail, and the wheelhouse. Remote helms test this static
 * outline. They do not integrate the pods.
 */
export function ferryShape(): BoatShape {
  if (cached) return cached
  const slices: HullSlice[] = [
    { y0: -1.7, y1: 0.15, xz: rect(5.3, 19.5) },
    { y0: 0.15, y1: DECK, xz: rect(BEAM, HALF) },
    { y0: DECK, y1: DECK + 1.15, xz: rect(BEAM + 0.1, HALF + 0.4) },
    { y0: DECK + 1.15, y1: DECK + 2.9, xz: new Float32Array([0.4, -5.1, 4.9, -5.1, 4.9, 6.3, 0.4, 6.3]) },
  ]
  const skin: number[] = []
  const push = (x: number, y: number, z: number) => { skin.push(x, y, z) }
  for (const z of [-18, -10, 0, 10, 18]) {
    for (const x of [-4.5, 0, 4.5]) push(x, -1.48, z)
  }
  push(0, -1.7, POD_Z)
  push(0, -1.7, -POD_Z)
  for (const z of [-HALF, 0, HALF]) {
    push(BEAM, DECK, z)
    push(-BEAM, DECK, z)
    push(BEAM, 0.4, z)
    push(-BEAM, 0.4, z)
  }
  push(4.7, DECK + 2.7, 0.5)
  push(0.5, DECK + 2.7, -4.9)
  push(0.5, DECK + 2.7, 6.0)
  let radius = 0
  for (let i = 0; i < skin.length; i += 3) radius = Math.max(radius, Math.hypot(skin[i], skin[i + 2]))
  radius = Math.max(radius, Math.hypot(BEAM + 0.2, HALF + 1.6))
  cached = {
    slices,
    skin: new Float32Array(skin),
    skinMinY: -1.7,
    radius,
    spars: [],
  }
  return cached
}
