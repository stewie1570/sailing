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

const BLUE: RGB = [0.22, 0.55, 0.78]
const BLUE_DARK: RGB = [0.13, 0.38, 0.58]
const WHITE: RGB = [0.93, 0.94, 0.95]
const DECK_GREY: RGB = [0.55, 0.57, 0.6]
const WINDOW: RGB = [0.1, 0.16, 0.22]
const RAIL: RGB = [0.86, 0.88, 0.9]
const RED: RGB = [0.78, 0.16, 0.13]
const YELLOW: RGB = [0.9, 0.74, 0.16]
const LANE: RGB = [0.78, 0.74, 0.46]
const METAL: RGB = [0.28, 0.3, 0.33]
const METAL_DARK: RGB = [0.16, 0.17, 0.19]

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
  const taper = 1 - 0.34 * smoothstep(13.5, HALF, zAbs)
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
  const U = 16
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
  const U = 16
  const deckY = DECK + 0.02
  const edge: { x: number; y: number; z: number }[] = []
  const center: number[] = []
  const starboard: number[] = []
  const port: number[] = []
  for (let i = 0; i <= U; i++) {
    const p = hullPoint(i / U, DECK_EDGE)
    edge.push(p)
    center.push(vert(g, 0, deckY, p.z, DECK_GREY))
    starboard.push(vert(g, p.x, deckY, p.z, DECK_GREY))
    port.push(vert(g, -p.x, deckY, p.z, DECK_GREY))
  }
  for (let i = 0; i < U; i++) {
    // Front faces point up. The other order is culled, so the water shows through.
    quad(g, center[i], center[i + 1], starboard[i + 1], starboard[i])
    quad(g, port[i], port[i + 1], center[i + 1], center[i])
  }
  addGunwaleLip(g, edge, deckY)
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
    for (let i = 0; i < edge.length - 1; i++) {
      if (edge[i].y <= deckY + 1e-3 && edge[i + 1].y <= deckY + 1e-3) continue
      if (side > 0) {
        quad(g, low[i], low[i + 1], high[i + 1], high[i])
        quad(g, low[i], high[i], high[i + 1], low[i + 1])
      } else {
        quad(g, low[i], high[i], high[i + 1], low[i + 1])
        quad(g, low[i], low[i + 1], high[i + 1], high[i])
      }
    }
  }
}

const STEEL: RGB = [0.62, 0.64, 0.66]

/** One sloping plate at each end. No cheeks, so there is nothing that shows from only one side. */
function addRamps(g: Geo) {
  for (const end of [1, -1]) {
    const zIn = end * (HALF - 1.6)
    const zOut = end * (HALF + 1.55)
    const yIn = DECK + 0.08
    const yOut = yIn - 0.42
    const x = 5.05
    const lip = x * 0.92
    const a = vert(g, -x, yIn, zIn, STEEL)
    const b = vert(g, x, yIn, zIn, STEEL)
    const c = vert(g, lip, yOut, zOut, STEEL)
    const d = vert(g, -lip, yOut, zOut, STEEL)
    if (end > 0) quad(g, a, d, c, b)
    else quad(g, a, b, c, d)
  }
}

/** One face, normal following a, b, c. Used for glass that should not be seen from inside. */
function addPane(
  g: Geo,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
  color: RGB,
) {
  const a = vert(g, ax, ay, az, color)
  const b = vert(g, bx, by, bz, color)
  const c = vert(g, cx, cy, cz, color)
  const d = vert(g, dx, dy, dz, color)
  quad(g, a, b, c, d)
}

/**
 * A solid cabin. Faces point outward, and the glass is painted on the
 * outside, so the room has no interior and you cannot see in.
 */
function addHouse(g: Geo) {
  const { x0, x1, z0, z1, y0, y1 } = HOUSE
  const cx = (x0 + x1) / 2
  const cz = (z0 + z1) / 2
  const wy0 = y0 + 1.02
  const wy1 = y0 + 1.86
  const o = 0.04
  addBox(g, cx, (y0 + y1) / 2, cz, x1 - x0, y1 - y0, z1 - z0, WHITE)
  addPane(g, x0 + 0.4, wy0, z1 + o, x1 - 0.4, wy0, z1 + o, x1 - 0.4, wy1, z1 + o, x0 + 0.4, wy1, z1 + o, WINDOW)
  addPane(g, x1 - 0.4, wy0, z0 - o, x0 + 0.4, wy0, z0 - o, x0 + 0.4, wy1, z0 - o, x1 - 0.4, wy1, z0 - o, WINDOW)
  addPane(g, x1 + o, wy0, z0 + 3.5, x1 + o, wy0, z0 + 1.3, x1 + o, wy1, z0 + 1.3, x1 + o, wy1, z0 + 3.5, WINDOW)
  addPane(g, x1 + o, wy0, z1 - 1.15, x1 + o, wy0, cz + 0.4, x1 + o, wy1, cz + 0.4, x1 + o, wy1, z1 - 1.15, WINDOW)
  addPane(g, x0 - o, wy0, -3.5, x0 - o, wy0, -1.5, x0 - o, wy1, -1.5, x0 - o, wy1, -3.5, WINDOW)
  addPane(g, x0 - o, y0 + 0.08, 0.55, x0 - o, y0 + 0.08, 1.55, x0 - o, y0 + 1.95, 1.55, x0 - o, y0 + 1.95, 0.55, METAL_DARK)
  addBox(g, cx, y1 - 0.08, cz, x1 - x0 + 0.22, 0.16, z1 - z0 + 0.36, BLUE)
  addBox(g, cx, y1 + 0.06, cz, x1 - x0 + 0.42, 0.1, z1 - z0 + 0.55, WHITE)
  addCylinderBetween(g, 3.15, y1 + 0.12, -1.4, 3.15, y1 + 0.85, -1.4, 0.06, METAL)
  addCylinderBetween(g, 3.15, y1 + 0.82, -1.4, 3.15, y1 + 1.05, -1.4, 0.38, WHITE)
  addCylinderBetween(g, 1.7, y1 + 0.1, -3.2, 1.7, y1 + 1.55, -3.2, 0.16, METAL_DARK)
  addCylinderBetween(g, 2.5, y1 + 0.12, 1.6, 2.5, y1 + 2.7, 1.6, 0.07, METAL)
  addCylinderBetween(g, 2.05, y1 + 0.14, 3.4, 2.05, y1 + 1.7, 3.4, 0.03, METAL_DARK)
  addCylinderBetween(g, x1 - 0.55, y0 + 1.05, z1 + 0.12, x1 - 0.55, y0 + 1.05, z1 + 0.24, 0.32, RED)
  addCylinderBetween(g, x1 - 0.55, y0 + 1.05, z1 + 0.15, x1 - 0.55, y0 + 1.05, z1 + 0.26, 0.16, WHITE)
}

function addDressing(g: Geo) {
  // Lane paint on the vehicle deck, clear of the grey used for the deck planks.
  for (const x of [-1.55, -3.55]) {
    addBox(g, x, DECK + 0.045, -1, 0.1, 0.03, 28, LANE)
  }
  for (const z of [-12, 0, 12]) {
    addCylinderBetween(g, -4.7, DECK, z, -4.7, DECK + 0.55, z, 0.12, METAL)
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

function addRails(g: Geo) {
  for (const side of [1, -1]) {
    const pts: { x: number; y: number; z: number }[] = []
    for (const z of RAIL_POSTS) {
      const p = railPost(z)
      const x = side * p.x
      const y0 = p.y
      const y1 = y0 + 1.05
      addCylinderBetween(g, x, y0, z, x, y1, z, 0.045, RAIL)
      pts.push({ x, y: y1, z })
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      addCylinderBetween(g, a.x, a.y, a.z, b.x, b.y, b.z, 0.028, RAIL)
    }
  }
  // A few rings along the starboard lane, where the photo shows them.
  for (const z of [-8, 0, 8]) {
    addCylinderBetween(g, -5.35, DECK + 1.15, z, -5.35, DECK + 1.15, z + 0.08, 0.28, RED)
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

export function buildFerry(): THREE.Mesh {
  const g: Geo = { pos: [], col: [], idx: [] }
  addHull(g)
  addDeck(g)
  addRamps(g)
  addDressing(g)
  addRails(g)
  addFender(g)
  addPodMounts(g)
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
