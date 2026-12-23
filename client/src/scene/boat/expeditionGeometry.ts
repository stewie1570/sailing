import { Vector3 } from 'three'
import { bubbleCenter, bubbleRadii } from './tritonView'
import type { BoatShape } from './geometry'
import { addBox, addCylinderBetween as tube, quad, toMesh, vert, type Geo, type RGB } from './meshParts'

const white: RGB = [0.92, 0.95, 1]
const teak: RGB = [0.59, 0.38, 0.22]
const glass: RGB = [0.025, 0.095, 0.14]
const steel: RGB = [0.26, 0.33, 0.38]
const navy: RGB = [0.012, 0.027, 0.046]
const yellow: RGB = [1, 0.56, 0.012]

// Longitudinal station, half beam. The loft, collision samples and
// mooring points all use the same origin as the propulsion model.
const yacht = [[-81.25, 8], [-74, 10], [-57, 11.2], [32, 11.2], [50, 10.1],
  [62, 8.1], [74, 4.4], [81.25, 0.16]]
const sub = [[-2.275, 1.2], [-1.5, 1.8], [1.25, 1.8], [2.275, 0.75]]

function outline(stations: number[][]) {
  return new Float32Array([
    ...stations.flatMap(([z, w]) => [w, z]),
    ...stations.slice().reverse().flatMap(([z, w]) => [-w, z]),
  ])
}

function envelope(stations: number[][], draft: number, height: number, radius: number): BoatShape {
  const skin: number[] = []
  for (let i = 1; i < stations.length; i++) {
    const [a, left] = stations[i - 1], [b, right] = stations[i]
    const count = Math.ceil((b - a) / 5)
    for (let j = 0; j <= count; j++) {
      const z = a + (b - a) * j / count
      const w = left + (right - left) * j / count
      for (const x of [-w, -w / 2, 0, w / 2, w]) skin.push(x, -draft, z)
    }
  }
  return { slices: [{ y0: -draft, y1: height, xz: outline(stations) }],
    skin: new Float32Array(skin), skinMinY: -draft, radius, spars: [] }
}

export const eclipseShape = envelope(yacht, 5.9, 6, 82)
eclipseShape.slices.push(
  { y0: 6, y1: 17, xz: outline([[-56, 10], [46, 10]]) },
  { y0: 17, y1: 22, xz: outline([[-25, 8], [29, 8]]) },
  { y0: 22, y1: 35, xz: outline([[-10, 4], [7, 4]]) },
)
export const tritonShape = envelope(sub, 1.5, 0.9, 2.8)

export const expeditionLeads = {
  eclipse: [-1, 1].flatMap(side => [-60, -32, 0, 32, 53].map(z =>
    new Vector3(side * (z === 53 ? 9.4 : 11), 6.1, z))),
  triton: [-1, 1].flatMap(side => [-1, 1].map(z => new Vector3(side * 1.3, 0.22, z))),
}

export const expeditionLights = {
  eclipse: { port: new Vector3(10, 14, 31), stern: new Vector3(0, 6.2, -81), mast: new Vector3(0, 35, 2) },
  triton: { port: new Vector3(1.4, 0.2, 1), stern: new Vector3(0, 0.2, -2), mast: new Vector3(0, 0.9, 0) },
}

// Chamfered ends, sloping window bands and a separate flat cap.
function deck(g: Geo, plan: number[][], layers: number[][], colors: RGB[], cap: RGB) {
  const points = outline(plan)
  let previous: number[] = []
  for (const [i, [y, scale, shift]] of layers.entries()) {
    const ring = []
    for (let j = 0; j < points.length; j += 2) {
      ring.push(vert(g, points[j] * scale, y, points[j + 1] * scale + shift, colors[i]))
    }
    if (i) {
      for (let j = 0; j < ring.length; j++) {
        const next = (j + 1) % ring.length
        quad(g, previous[j], ring[j], ring[next], previous[next])
      }
    } else {
      for (let j = 2; j < ring.length; j++) g.idx.push(ring[0], ring[j - 1], ring[j])
    }
    previous = ring
  }
  const top = previous.map(v => vert(g, g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2], cap))
  for (let i = 2; i < top.length; i++) g.idx.push(top[0], top[i], top[i - 1])
}

function dome(g: Geo, x: number, y: number, z: number, rx: number, ry: number, rz: number, color: RGB, sectors = 16, bands = 10) {
  for (let i = 0; i <= bands; i++) {
    const a = Math.PI * i / bands
    for (let j = 0; j < sectors; j++) {
      const b = 2 * Math.PI * j / sectors
      const v = vert(g, x + rx * Math.sin(a) * Math.cos(b), y + ry * Math.cos(a),
        z + rz * Math.sin(a) * Math.sin(b), color)
      const next = j === sectors - 1 ? v - j : v + 1
      if (i) quad(g, v - sectors, next - sectors, next, v)
    }
  }
}

export function buildEclipse() {
  const g: Geo = { pos: [], col: [], idx: [] }
  deck(g, yacht, [[-5.9, 0.83, 0], [-1, 0.93, 0], [0.3, 0.95, 0], [0.55, 0.96, 0],
    [5.7, 1, 0], [6, 1, 0]], [navy, navy, navy, white, white, white], teak)
  for (let i = 0; i < 4; i++) {
    const y = 6 + 3.7 * i, w = 10.3 - i * 0.78
    const aft = -56 + i * 11, bow = 46 - i * 6
    deck(g, [[aft, w * 0.65], [aft + 5, w], [bow - 9, w], [bow, w * 0.53]],
      [[y, 1, 0], [y + 0.8, 1, 0], [y + 1, 1, 0], [y + 2.9, 0.93, -1],
        [y + 3, 1.02, 0], [y + 3.7, 1.02, 0]],
      [white, white, glass, glass, white, white], i === 3 ? white : teak)
  }
  for (const side of [-1, 1]) {
    // Bridge wings reach the beam on either side of the upper deckhouse.
    addBox(g, side * 8.6, 16.96, 24, 5.2, 0.28, 4, white)
    const railX = side * 11.14
    for (const z of [22.06, 25.94]) {
      tube(g, railX, 17.1, z, railX, 18.05, z, 0.045, steel)
      tube(g, railX, 18.05, z, side * 6, 18.05, z, 0.045, steel)
    }
    tube(g, railX, 18.05, 22, railX, 18.05, 26, 0.045, steel)
    // Flush glazing only needs the outer face.
    for (let z = -54; z < 33; z += 4) {
      const x = 11.15 * side
      quad(g, vert(g, x, 3.3, z + side * 1.35, glass), vert(g, x, 3.3, z - side * 1.35, glass),
        vert(g, x, 4.05, z - side * 1.35, glass), vert(g, x, 4.05, z + side * 1.35, glass))
    }
    tube(g, side * 11, 6.9, -57, side * 11, 6.9, 32, 0.08, steel)
    for (let z = -57; z < 33; z += 5) tube(g, side * 11, 6, z, side * 11, 6.9, z, 0.07, steel, { sides: 4 })
    tube(g, side * 3.5, 20, -7, side * 3.5, 26, -10, 1.7, white, { capped: true })
    dome(g, side * 3.5, 26.7, 2, 1.75, 1.75, 1.75, white, 10, 6)
    // Continue the rail along the tapered bow, with intermediate stanchions.
    for (let i = 4; i < yacht.length; i++) {
      const [a, w] = yacht[i - 1], [b, v] = yacht[i]
      const x = side * (w - 0.12), end = side * (v - 0.12)
      tube(g, x, 6.9, a, end, 6.9, b, 0.075, white, { sides: 4 })
      tube(g, x, 6.18, a, end, 6.18, b, 0.14, white, { sides: 4 })
      for (const f of [0, 0.33, 0.66]) {
        const at = x + f * (end - x), z = a + f * (b - a)
        tube(g, at, 6.1, z, at, 6.9, z, 0.06, steel, { sides: 4 })
      }
    }
    // Twin windlasses, chain runs, bow fairleads and mooring bitts.
    const x = side * 2.05
    addBox(g, x, 6.09, 71.4, 1.8, 0.18, 3, steel)
    tube(g, x, 6.15, 71, x, 6.95, 71, 0.56, navy, { sides: 8, capped: true })
    tube(g, x, 6.86, 71, x, 7.03, 71, 0.68, steel, { sides: 8, capped: true })
    tube(g, x, 6.33, 71, side * 1.15, 6.33, 78, 0.14, navy, { sides: 4 })
    addBox(g, side * 1.15, 6.25, 77.6, 0.78, 0.5, 1.1, steel)
    for (const z of [52, 66]) {
      const bx = side * (z === 52 ? 8.5 : 5.5)
      addBox(g, bx, 6.1, z, 0.85, 0.2, 1.7, navy)
      for (const dz of [-0.5, 0.5]) addBox(g, bx, 6.41, z + dz, 0.4, 0.6, 0.4, steel)
    }
    addBox(g, side * 1.5, 6.13, 60, 0.42, 0.04, 4, white)
  }
  tube(g, 0, 6, 80.2, 0, 8.5, 80.2, 0.07, steel)
  // Paint the helideck markings as flat strips instead of tubular geometry.
  addBox(g, 0, 6.13, 60, 3, 0.04, 0.42, white)
  const center = vert(g, 0, 6.04, 60, steel)
  for (let i = 0; i < 32; i++) {
    const a = i * Math.PI / 16, b = (i + 1) * Math.PI / 16
    const mark = (angle: number, r: number, y: number, color: RGB) =>
      vert(g, r * Math.cos(angle), y, 60 + r * Math.sin(angle), color)
    g.idx.push(center, mark(b, 6.65, 6.04, steel), mark(a, 6.65, 6.04, steel))
    quad(g, mark(a, 5.85, 6.08, white), mark(b, 5.85, 6.08, white),
      mark(b, 6.12, 6.08, white), mark(a, 6.12, 6.08, white))
    if (i % 2 === 0) quad(g, mark(a, 6.38, 6.08, yellow), mark(b, 6.38, 6.08, yellow),
      mark(b, 6.63, 6.08, yellow), mark(a, 6.63, 6.08, yellow))
  }
  tube(g, 0, 20, 6, 0, 35, 2, 0.55, white)
  tube(g, -5, 25, 2, 5, 25, 2, 0.33, white)
  tube(g, -3, 31, 3, 3, 31, 3, 0.22, white)
  // Transom trim, pool and sunbeds.
  addBox(g, 0, 5.87, -81.15, 15.9, 0.33, 0.24, white)
  addBox(g, 0, 6.13, -61.6, 10, 0.26, 6, white)
  addBox(g, 0, 6.27, -61.6, 9, 0.08, 5, [0.05, 0.56, 0.77])
  for (const side of [-1, 1]) {
    tube(g, side * 8, 7, -81, side * 11, 7, -57, 0.1, white)
    for (let i = 0; i < 4; i++) {
      const z = -78 + 5 * i
      tube(g, side * (8.4 + i * 0.62), 6, z, side * (8.4 + i * 0.62), 7, z, 0.09, white)
      addBox(g, side * 6.7, 6.27, z + 1, 1.35, 0.5, 3, white)
      addBox(g, side * 6.7, 6.64, z + 2, 1.3, 0.25, 0.8, glass)
    }
  }
  // Slewing crane pedestal and aft cradle.
  tube(g, -5, 6, -77, -5, 9, -77, 0.79, white, { sides: 8, capped: true })
  tube(g, -5, 8.5, -77, -5, 9.05, -77, 0.84, steel, { sides: 8, capped: true })
  for (const side of [-1, 1]) addBox(g, side * 1.1, 6.15, -70, 0.35, 0.3, 5, steel)
  return toMesh(g, 'Eclipse')
}

export function buildTriton() {
  const g: Geo = { pos: [], col: [], idx: [] }
  dome(g, ...bubbleCenter.toArray(), ...bubbleRadii.toArray(), glass)
  dome(g, 0, -0.37, -1.05, 1.42, 0.82, 1.225, yellow)
  for (const side of [-1, 1]) {
    const x = side * 1.45
    tube(g, x, -0.44, -1.96, x, -0.44, 1.24, 0.35, yellow, { sides: 12, capped: true })
    tube(g, x, -0.44, -2, x, -0.44, -1.95, 0.29, navy, { sides: 12, capped: true })
    tube(g, x, -0.44, 1.24, x, -0.44, 1.29, 0.2, white, { capped: true })
    tube(g, side * 1.1, -0.64, 0, side * 1.1, 0.25, 0, 0.34, navy, { sides: 12, capped: true })
    tube(g, side * 1.1, -1.4, -1.85, side * 1.1, -1.4, 1.68, 0.1, steel)
    for (const z of [-1, 1]) tube(g, side * 1.1, -1.4, z, x, -0.5, z, 0.08, steel)
    tube(g, side * 1.15, -0.73, 0, side * 1.15, -0.73, 1.68, 0.08, yellow)
  }
  // Pressure dome frame, inspection hatch and protective grilles.
  for (let i = 0; i < 16; i++) {
    const a = Math.PI * i / 16, b = Math.PI * (i + 1) / 16
    tube(g, 1.2 * Math.cos(a), 1.14 * Math.sin(a) - 0.25, 0.46,
      1.2 * Math.cos(b), 1.14 * Math.sin(b) - 0.25, 0.46, 0.042, steel)
  }
  tube(g, 0, 0.29, -1.05, 0, 0.5, -1.05, 0.48, steel, { sides: 16, capped: true })
  tube(g, 0, 0.5, -1.05, 0, 0.53, -1.05, 0.39, yellow, { sides: 16, capped: true })
  for (const side of [-1, 1]) {
    const x = side * 1.45
    for (const dx of [-0.16, 0, 0.16]) {
      tube(g, x + dx, -0.69, -2.01, x + dx, -0.19, -2.01, 0.022, steel)
      tube(g, side * 1.1 + dx, 0.26, -0.28, side * 1.1 + dx, 0.26, 0.28, 0.022, steel)
    }
    tube(g, side * 0.8, 0, -1.58, side * 0.8, 0.54, -1.58, 0.035, steel)
    tube(g, side * 0.8, 0.54, -1.58, side * 0.8, 0.54, -0.45, 0.035, steel)
    tube(g, side * 0.8, 0.54, -0.45, side * 0.8, 0, -0.45, 0.035, steel)
    addBox(g, side * 0.42, -0.25, -2.16, 0.45, 0.18, 0.11, side > 0 ? [1, 0.06, 0.03] : [0.05, 0.85, 0.4])
  }
  // Thin forward seal follows the ellipsoid around the panoramic window.
  for (let i = 0; i < 32; i++) {
    const a = i * Math.PI / 16, b = (i + 1) * Math.PI / 16
    tube(g, Math.cos(a), 0.96 * Math.sin(a) - 0.25, 1.56,
      Math.cos(b), 0.96 * Math.sin(b) - 0.25, 1.56, 0.026, steel)
  }
  addBox(g, 0, -0.58, 1.39, 1.18, 0.26, 0.32, navy)
  addBox(g, 0, -0.45, 1.39, 1.2, 0.025, 0.34, steel)
  for (const side of [-1, 1]) {
    addBox(g, side * 0.32, -0.43, 1.39, 0.43, 0.018, 0.21, glass)
    for (let i = 0; i < 4; i++) {
      addBox(g, side * (0.2 + i * 0.08), -0.418, 1.39, 0.04, 0.01, 0.06 + i * 0.026, [0.14, 0.85, 0.82])
    }
  }
  return toMesh(g, 'Triton')
}
