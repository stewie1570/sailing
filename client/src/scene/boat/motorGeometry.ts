import * as THREE from 'three'
import type { BoatShape } from './geometry'
import { addBox, addCylinderBetween, quad, toMesh, vert, type Geo, type RGB } from './meshParts'
import { MOTOR_Z } from './motorDynamics'
import { MOTOR_BEAM, MOTOR_LOA } from './vessel'

const WHITE: RGB = [0.92, 0.94, 0.94]
const GELCOAT: RGB = [0.72, 0.8, 0.83]
const DECK: RGB = [0.61, 0.68, 0.68]
const TRIM: RGB = [0.024, 0.06, 0.09]
const CHROME: RGB = [0.45, 0.53, 0.56]
const GLASS: RGB = [0.125, 0.31, 0.4]
const VINYL: RGB = [0.86, 0.77, 0.59]
const HALF = MOTOR_LOA / 2
const BEAM = MOTOR_BEAM / 2
const FLOOR = 0.34

export const MOTOR_WHEEL = new THREE.Vector3(0.16, 1.28, -0.46)
export const MOTOR_PILOT = new THREE.Vector3(-0.55, FLOOR, -2.2)
export const MOTOR_CARGO = { x: 0, y: 0.68, z: 2.22 }
export const MOTOR_LEADS = [-1, 1].flatMap(side => [
  new THREE.Vector3(side * 1.12, 0.7, -3.25),
  new THREE.Vector3(side * 0.81, 0.82, 2.65),
])
export const MOTOR_LIGHTS = {
  port: new THREE.Vector3(0.91, 0.82, 2.65),
  stern: new THREE.Vector3(0, 2.54, -1.3),
  mast: new THREE.Vector3(0, 2.85, 0.66),
}

// Station z, half beam, keel and sheer. Loft both sides including the
// recessed cockpit, so the gunwale follows the flare right up to the bow.
const stations = [
  [-HALF, 1.16, -0.33, 0.61], [-3.25, 1.21, -0.36, 0.63],
  [-1, BEAM, -0.39, 0.65], [0.65, BEAM, -0.36, 0.68],
  [1.5, 1.23, -0.29, 0.7], [2.25, 1.06, -0.17, 0.73],
  [2.65, 0.9, -0.05, 0.76], [3.15, 0.63, 0.12, 0.8],
  [3.55, 0.32, 0.34, 0.84], [HALF, 0.035, 0.48, 0.86],
]

function addHull(g: Geo) {
  for (const side of [-1, 1]) {
    const sections = stations.map(([z, w, keel, rail]) => {
      const floor = z >= 1.5 ? MOTOR_CARGO.y : FLOOR
      const chine = keel + (rail - keel) * 0.28
      // Let the inside edges meet at the stem, closing the recess above the deck.
      const inner = Math.max(0, w - 0.15)
      return [
        [0, keel], [w * 0.84, chine], [w * 0.9, chine + 0.035],
        [w * 0.94, rail - 0.18], [w, rail - 0.08], [w, rail - 0.045],
        [w, rail], [inner, rail], [inner, floor], [0, floor],
      ].map(([x, y]) => new THREE.Vector3(side * x, y, z))
    })
    const colors = [TRIM, WHITE, GELCOAT, WHITE, TRIM, WHITE, WHITE, GELCOAT, DECK]
    for (let i = 1; i < sections.length; i++) {
      const a = sections[i - 1], b = sections[i]
      colors.forEach((color, j) => {
        const point = (p: THREE.Vector3) => vert(g, p.x, p.y, p.z, color)
        const face = [a[j], a[j + 1], b[j + 1], b[j]]
        // The last half-deck narrows to a triangle at the centreline.
        if (face[2].equals(face[3])) face.pop()
        if (side < 0) face.reverse()
        if (face.length === 3) g.idx.push(point(face[0]), point(face[1]), point(face[2]))
        else quad(g, point(face[0]), point(face[1]), point(face[2]), point(face[3]))
      })
    }
    for (const section of [sections[0], sections[sections.length - 1]]) {
      const end = section.map(p => vert(g, p.x, p.y, p.z, GELCOAT))
      const triangles = THREE.ShapeUtils.triangulateShape(section.map(p => new THREE.Vector2(p.x, p.y)), [])
      for (const [a, b, c] of triangles) {
        if (section === sections[0]) g.idx.push(end[c], end[b], end[a])
        else g.idx.push(end[a], end[b], end[c])
      }
    }
  }
}

// Chamfered horizontal sections for the canopy, upholstery and engine cover.
function moulding(g: Geo, x: number, z: number, layers: [number, number, number, RGB][]) {
  let previous: number[] = []
  for (const [y, w, d, color] of layers) {
    const r = Math.min(w, d) * 0.34
    const ring = [
      [-w + r, -d], [w - r, -d], [w, -d + r], [w, d - r],
      [w - r, d], [-w + r, d], [-w, d - r], [-w, -d + r],
    ].map(([dx, dz]) => vert(g, x + dx, y, z + dz, color))
    if (previous.length) {
      ring.forEach((v, i) => {
        const j = (i + 1) % ring.length
        quad(g, previous[i], v, ring[j], previous[j])
      })
    } else {
      for (let i = 2; i < ring.length; i++) g.idx.push(ring[0], ring[i - 1], ring[i])
    }
    previous = ring
  }
  // Give the broad upper surface a separate normal from its edges.
  const top = previous.map(i => vert(g, g.pos[3 * i], g.pos[3 * i + 1], g.pos[3 * i + 2], layers[layers.length - 1][3]))
  for (let i = 2; i < top.length; i++) g.idx.push(top[0], top[i], top[i - 1])
}

export function buildMotorboat() {
  const g: Geo = { pos: [], col: [], idx: [] }
  addHull(g)
  addBox(g, 0, 0.47, -3.46, 2.12, 0.27, 0.61, WHITE)
  // Flush hatch in the fishing platform and a recessed latch.
  moulding(g, 0, 2.31, [[0.681, 0.56, 0.64, CHROME], [0.69, 0.545, 0.625, WHITE]])
  addBox(g, 0, 0.7, 1.79, 0.13, 0.016, 0.046, CHROME)
  addBox(g, 0, FLOOR + 0.006, -2.32, 0.89, 0.012, 0.77, CHROME)
  addBox(g, 0, FLOOR + 0.014, -2.32, 0.86, 0.01, 0.74, GELCOAT)
  addBox(g, 0, FLOOR + 0.024, -2.58, 0.13, 0.014, 0.046, CHROME)
  addBox(g, 0, 0.45, -3.86, 0.46, 0.24, 0.24, CHROME)
  // Console, windscreen, instruments and helm seat.
  moulding(g, 0, 0.21, [
    [FLOOR, 0.55, 0.57, DECK], [1.08, 0.52, 0.55, WHITE],
    [1.49, 0.47, 0.38, WHITE], [1.54, 0.45, 0.35, GELCOAT],
  ])
  // Open windshield inside the two uprights and trim rails.
  addBox(g, 0, 1.54, 0.48, 0.93, 0.03, 0.05, TRIM)
  addBox(g, 0, 1.98, 0.48, 0.93, 0.03, 0.05, TRIM)
  addBox(g, 0, 1.37, -0.25, 0.76, 0.26, 0.09, TRIM)
  addBox(g, -0.16, 1.39, -0.301, 0.31, 0.17, 0.02, GLASS)
  const { x, y, z } = MOTOR_WHEEL
  addCylinderBetween(g, x, y, z + 0.01, x, y, -0.26, 0.045, CHROME, { sides: 16 })
  addBox(g, -0.35, 1.24, -0.35, 0.1, 0.085, 0.12, CHROME)
  addCylinderBetween(g, -0.35, 1.24, -0.4, -0.35, 1.38, -0.43, 0.025, TRIM, { capped: true })
  moulding(g, 0, -1.19, [[FLOOR, 0.48, 0.27, GELCOAT], [0.92, 0.48, 0.27, WHITE]])
  addBox(g, 0, 0.64, -1.461, 0.71, 0.36, 0.016, CHROME)
  addBox(g, 0, 0.64, -1.47, 0.68, 0.33, 0.017, WHITE)
  addBox(g, 0, 0.75, -1.49, 0.12, 0.026, 0.03, TRIM)
  moulding(g, 0, -1.18, [[0.9, 0.57, 0.32, VINYL], [1.03, 0.56, 0.31, WHITE]])
  moulding(g, 0, -1.49, [[1, 0.55, 0.1, VINYL], [1.39, 0.54, 0.09, WHITE]])
  addCylinderBetween(g, -0.48, 1.17, -1.69, 0.48, 1.17, -1.69, 0.022, CHROME)
  for (const x of [-0.46, 0.46]) {
    addCylinderBetween(g, x, 1.17, -1.69, x, 1.17, -1.55, 0.022, CHROME)
  }
  // T-top with swept supports, radio aerial and running lights.
  for (const side of [-1, 1]) {
    const x = side * 0.55
    addCylinderBetween(g, x, FLOOR, 0.69, x, 2.41, 0.33, 0.031, WHITE)
    addCylinderBetween(g, x, FLOOR, -0.28, x, 2.41, -0.56, 0.031, WHITE)
    addCylinderBetween(g, x, 1.47, -0.44, x, 1.47, 0.49, 0.022, WHITE)
    addCylinderBetween(g, x, 1.94, -0.5, x, 2.4, -1.1, 0.022, WHITE)
    addBox(g, side * 0.65, 0.61, -3.47, 0.72, 0.016, 0.49, CHROME)
    addBox(g, side * 0.65, 0.62, -3.47, 0.69, 0.016, 0.46, GELCOAT)
    addBox(g, side * 0.65, 0.636, -3.33, 0.12, 0.018, 0.03, CHROME)
    addCylinderBetween(g, side * 0.45, 1.53, 0.48, side * 0.45, 1.98, 0.48, 0.023, CHROME)
    addBox(g, side * 0.93, 0.4, -3.93, 0.46, 0.08, 0.31, WHITE)
  }
  moulding(g, 0, -0.2, [[2.38, 0.82, 1.04, GLASS], [2.44, 0.92, 1.13, WHITE], [2.51, 0.86, 1.09, WHITE]])
  addCylinderBetween(g, 0, 2.49, 0.66, 0, 2.85, 0.66, 0.024, CHROME)
  addCylinderBetween(g, 0.58, 2.49, -0.9, 0.58, 3.58, -1.21, 0.012, TRIM)
  for (const lead of MOTOR_LEADS) addBox(g, lead.x, lead.y - 0.03, lead.z, 0.07, 0.06, 0.22, CHROME)
  return toMesh(g, 'motorboat')
}

export function buildOutboard() {
  const g: Geo = { pos: [], col: [], idx: [] }
  moulding(g, 0, -0.18, [
    [0.45, 0.18, 0.22, CHROME], [0.66, 0.27, 0.35, WHITE],
    [0.77, 0.29, 0.36, WHITE], [0.78, 0.29, 0.36, TRIM],
    [0.86, 0.3, 0.37, TRIM], [0.87, 0.3, 0.37, WHITE],
    [1.19, 0.28, 0.34, WHITE], [1.32, 0.22, 0.28, GELCOAT],
  ])
  // Rear air intake, side gills and midsection below the cowling.
  addBox(g, 0, 1.07, -0.532, 0.29, 0.09, 0.02, TRIM)
  for (const side of [-1, 1]) {
    for (const y of [0.98, 1.03, 1.08]) {
      addBox(g, side * 0.29, y, -0.25, 0.016, 0.023, 0.23, TRIM)
    }
  }
  addBox(g, 0, 0.16, -0.08, 0.22, 0.75, 0.31, GELCOAT)
  addBox(g, 0, -0.18, -0.14, 0.33, 0.035, 0.45, WHITE)
  addBox(g, 0, -0.42, -0.11, 0.052, 0.5, 0.2, CHROME)
  addCylinderBetween(g, 0, -0.43, -0.32, 0, -0.43, 0.09, 0.085, CHROME)
  return toMesh(g, 'outboard')
}

const outline = new Float32Array([
  ...stations.flatMap(([z, w]) => [w, z]),
  ...stations.slice().reverse().flatMap(([z, w]) => [-w, z]),
])
const shape: BoatShape = {
  slices: [
    { y0: -0.39, y1: 0.86, xz: outline },
    { y0: -0.67, y1: 1.32, xz: new Float32Array([-0.5, -4.6, 0.5, -4.6, 0.5, -HALF, -0.5, -HALF]) },
    { y0: 0.86, y1: 2.38, xz: new Float32Array([-0.56, -1.6, 0.56, -1.6, 0.56, 0.8, -0.56, 0.8]) },
    { y0: 2.38, y1: 2.51, xz: new Float32Array([-0.92, -1.33, 0.92, -1.33, 0.92, 0.93, -0.92, 0.93]) },
  ],
  skin: new Float32Array([
    ...stations.flatMap(([z, w, keel, rail]) => [0, keel, z, w, rail, z, -w, rail, z]),
    0, -0.67, MOTOR_Z - 0.11,
  ]),
  skinMinY: -0.67,
  radius: 4.65,
  spars: [],
}

export function motorShape() {
  return shape
}

/** One mesh for the passenger, with the origin at the soles of the boots. */
export function buildPilot() {
  const g: Geo = { pos: [], col: [], idx: [] }
  const orange: RGB = [1, 0.19, 0.012]
  const navy: RGB = [0.024, 0.053, 0.11]
  const skin: RGB = [0.55, 0.29, 0.16]
  const tube = addCylinderBetween
  for (const side of [-1, 1]) {
    const x = side * 0.15
    addBox(g, x, 0.055, 0.04, 0.14, 0.11, 0.27, TRIM)
    tube(g, x, 0.09, 0, x, 0.5, 0.04, 0.077, navy)
    tube(g, x, 0.49, 0.04, side * 0.1, 0.93, 0, 0.096, navy)
    tube(g, side * 0.205, 1.39, 0, side * 0.26, 1.08, -0.02, 0.077, navy, { capped: true })
    tube(g, side * 0.26, 1.1, -0.02, side * 0.22, 0.86, 0.12, 0.064, navy)
    tube(g, side * 0.22, 0.88, 0.11, side * 0.205, 0.77, 0.14, 0.052, skin, { capped: true })
  }
  moulding(g, 0, 0, [[0.83, 0.18, 0.12, navy], [1, 0.19, 0.13, navy],
    [1.01, 0.2, 0.15, orange], [1.14, 0.215, 0.16, orange],
    [1.15, 0.215, 0.16, WHITE], [1.21, 0.22, 0.16, WHITE],
    [1.22, 0.22, 0.16, orange], [1.42, 0.23, 0.15, orange], [1.48, 0.12, 0.11, orange]])
  tube(g, 0, 1.45, 0, 0, 1.57, 0, 0.07, skin)
  moulding(g, 0, 0.02, [[1.52, 0.07, 0.09, skin], [1.59, 0.1, 0.11, skin], [1.72, 0.1, 0.11, skin]])
  addBox(g, 0, 1.65, 0.124, 0.17, 0.044, 0.024, GLASS)
  addBox(g, 0, 1.7, 0.12, 0.19, 0.018, 0.15, navy)
  moulding(g, 0, 0.01, [[1.69, 0.11, 0.13, navy], [1.76, 0.1, 0.12, navy], [1.8, 0.06, 0.07, navy]])
  return toMesh(g, 'Harbor pilot')
}
