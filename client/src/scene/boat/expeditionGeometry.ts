import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, OctahedronGeometry, Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { PLATFORM_FACE, PLATFORM_LENGTH } from '../pilotChallenge'
import { eclipse } from './expeditionDynamics'
import { bubbleCenter, bubbleRadii, consoleFace } from './tritonView'
import { convexXz, type BoatShape, type HullSlice } from './geometry'
import { addBox, addCylinderBetween as tube, quad, toMesh, vert, type Geo, type RGB } from './meshParts'

const white: RGB = [0.92, 0.95, 1]
const teak: RGB = [0.59, 0.38, 0.22]
const glass: RGB = [0.025, 0.095, 0.14]
const steel: RGB = [0.26, 0.33, 0.38]
const navy: RGB = [0.012, 0.027, 0.046]
const yellow: RGB = [1, 0.56, 0.012]

// Longitudinal station, half beam at -1 m, keel height and bottom half beam.
const stations = [
  [-81.25 * 0.93, 8 * 0.93, -1.4, 7],
  [-74 * 0.93, 10 * 0.93, -1.65, 8],
  [-60, 9.93, -1.95, 8.4],
  [-57 * 0.93, 11.2 * 0.93, -5.9, 8.8],
  [32 * 0.93, 11.2 * 0.93, -5.9, 8.8],
  [50 * 0.93, 10.1 * 0.93, -5.9, 7.4],
  [53, 8.3, -5.9, 6.8], [61, 6.5, -5.9, 5], [69, 4, -5.9, 2.5],
  [81.25 * 0.93, 0.16 * 0.93, -2.4, 0.09],
]
// Share the deck outline between the loft, rail and collision envelope.
const yacht = stations.map(([z, width]) => [z / 0.93, width / 0.93])
const sub = [[-2.275, 1.2], [-1.5, 1.8], [1.25, 1.8], [2.275, 0.75]]

function outline(stations: number[][]) {
  return new Float32Array([
    ...stations.flatMap(([z, w]) => [w, z]),
    ...stations.slice().reverse().flatMap(([z, w]) => [-w, z]),
  ])
}

function envelope(stations: number[][], draft: number, radius: number, slices: HullSlice[]): BoatShape {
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
  return { slices, skin: new Float32Array(skin), skinMinY: -draft, radius, spars: [] }
}

// The hull widens upward. Clip the loft at the top of each band, including
// the point where the sloping keel crosses that level at either end.
function submergedBand(y0: number, y1: number): HullSlice {
  const points: Vector3[] = []
  function pair(x: number, z: number) {
    points.push(new Vector3(x, y1, z), new Vector3(-x, y1, z))
  }
  for (const [i, [z, width, y, keel]] of stations.entries()) {
    if (y <= y1) pair(keel + (width - keel) * (y1 - y) / (-1 - y), z)
    if (!i) continue
    const [prevZ, , prevY, prevKeel] = stations[i - 1]
    if ((prevY <= y1) === (y <= y1)) continue
    const t = (y1 - prevY) / (y - prevY)
    pair(prevKeel + t * (keel - prevKeel), prevZ + t * (z - prevZ))
  }
  return { y0, y1, xz: convexXz(points) }
}

function gear(x: number, halfWidth: number, aft: number, bow: number, y0: number, y1: number): HullSlice {
  const xz = outline([[aft, halfWidth], [bow, halfWidth]])
  for (let i = 0; i < xz.length; i += 2) xz[i] += x
  return { y0, y1, xz }
}

// Leave open water between the rudders, shafts and pod. Cover the swept
// volume of moving gear even when the other helm's steering is unknown.
const levels = [-5.9, -5, -4, -3, -2.4, -1.95, -1.65, -1.4, -1]
export const eclipseShape = envelope(yacht, 5.9, 82, [
  ...levels.slice(1).map((top, i) => submergedBand(levels[i], top)),
  ...[-1, 1].flatMap(side => {
    const x = side * eclipse.screwX
    return [
      gear(x, 1.84, eclipse.screwZ - 0.32, eclipse.screwZ + 0.3, -5.72, -2.04),
      gear(x, 0.4, eclipse.screwZ, -53, -4.22, -2.8),
      gear(x, 1.16, -64.2, -62.8, -4, -1.35),
      gear(x, 1.36, eclipse.rudderZ - 2.1, eclipse.rudderZ + 1, -5.67, -1.3),
    ]
  }),
  gear(0, 2.4, eclipse.podZ - 2.4, eclipse.podZ + 2.4, -5.52, -1.35),
  // Triton meets the narrower waterline below the yacht's flared deck.
  { y0: -1, y1: 1.2, xz: outline(yacht).map(n => n * 0.966) },
  { y0: 1.2, y1: 6, xz: outline(yacht) },
  { y0: 6, y1: 17, xz: outline([[-56, 10], [46, 10]]) },
  { y0: 17, y1: 22, xz: outline([[-25, 8], [29, 8]]) },
  { y0: 22, y1: 35, xz: outline([[-10, 4], [7, 4]]) },
])

function boxSlice(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number): HullSlice {
  const left = Math.min(x0, x1), right = Math.max(x0, x1)
  return { y0, y1, xz: new Float32Array([left, z0, right, z0, right, z1, left, z1]) }
}

// Both platforms and the hull between them form a single solid band.
export const supriyaShape: BoatShape = {
  ...eclipseShape,
  slices: [...eclipseShape.slices, boxSlice(-PLATFORM_FACE, PLATFORM_FACE,
    -PLATFORM_LENGTH / 2, PLATFORM_LENGTH / 2, -0.3, 0.9)],
}

/** Both platforms move with Supriya. Batch by lighting, keeping the gold markers unlit. */
export function buildPilotDocks() {
  const platforms: BufferGeometry[] = []
  const markers: BufferGeometry[] = []
  function part(geometry: BufferGeometry, paint: number, x: number, y: number, z: number) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry
    const color = new Color(paint)
    const count = g.attributes.position.count
    const colors = new BufferAttribute(new Float32Array(count * 3), 3)
    for (let i = 0; i < count; i++) colors.setXYZ(i, color.r, color.g, color.b)
    return g.setAttribute('color', colors).translate(x, y, z)
  }
  for (const side of [-1, 1]) {
    const x = side * (PLATFORM_FACE - 1.25)
    platforms.push(part(new BoxGeometry(2.5, 0.9, PLATFORM_LENGTH), 0x965e36, x, 0.35, 0))
    platforms.push(part(new BoxGeometry(0.3, 2.6, 1.7), 0x19384c, x, 2.1, 0))
    markers.push(part(new BoxGeometry(0.32, 0.76, PLATFORM_LENGTH + 0.02), 0xf5c242, x + side * 1.1, 0.52, 0))
    for (const sign of [-1, 1]) {
      markers.push(part(new CylinderGeometry(0.14, 0.14, 1.5, 8), 0xffe08a,
        x + side, 1.55, sign * (PLATFORM_LENGTH / 2 - 0.25)))
    }
    markers.push(part(new OctahedronGeometry(0.48), 0xffda65, x + side * 0.16, 3.9, 0))
  }
  const deck = new Mesh(mergeGeometries(platforms), new MeshLambertMaterial({ vertexColors: true }))
  const gold = new Mesh(mergeGeometries(markers), new MeshBasicMaterial({ vertexColors: true }))
  deck.name = 'Pilot platforms'
  gold.name = 'Pilot markers'
  return [deck, gold]
}

function deckHouse(level: number): HullSlice {
  const y = 6 + 3.7 * level
  const w = (10.3 - level * 0.78) * 1.03
  const aft = (-56 + level * 11) * 1.03
  const bow = (46 - level * 6) * 1.03
  return {
    y0: y,
    y1: y + 3.75,
    xz: outline([[aft, w * 0.65], [aft + 5 * 1.03, w], [bow - 9 * 1.03, w], [bow, w * 0.53]]),
  }
}

/**
 * Camera envelope for Eclipse. The physics hull stays open above the waterline
 * at the stern and bow, while the chase lens has to stay out of the decks,
 * wings, crane and mast. Escape tests read slices only, so the spars stay empty.
 */
export const eclipseCameraShape: BoatShape = {
  ...eclipseShape,
  slices: [
    ...eclipseShape.slices.filter((slice) => slice.y1 <= 6),
    { y0: 5.7, y1: 15.2, xz: outline(yacht.map(([z, w]) => [z + Math.sign(z || 1) * 0.2, w * 1.02])) },
    deckHouse(0), deckHouse(1), deckHouse(2), deckHouse(3),
    boxSlice(-11.25, -5.95, 21.9, 26.1, 16.8, 18.15),
    boxSlice(5.95, 11.25, 21.9, 26.1, 16.8, 18.15),
    boxSlice(-5.9, -4.1, -77.9, -76.1, 6, 9.1),
    // Parked crane boom runs from the pedestal up over the stern cradle.
    boxSlice(-5.7, 0.7, -77.7, -69.3, 8.6, 14.7),
    boxSlice(-5.35, -1.65, -11.8, -5.2, 19.9, 26.8),
    boxSlice(1.65, 5.35, -11.8, -5.2, 19.9, 26.8),
    boxSlice(-5.4, -1.6, 0.1, 3.9, 24.8, 28.6),
    boxSlice(1.6, 5.4, 0.1, 3.9, 24.8, 28.6),
    boxSlice(-0.2, 0.2, 79.9, 80.5, 6, 8.6),
    { y0: 20, y1: 35.2, xz: outline([[-10, 5.4], [7, 5.4]]) },
  ],
  spars: [],
}

// The skids, thrusters and crown of the pressure dome have different beams.
export const tritonShape = envelope(sub, 1.5, 2.8, [
  { y0: -1.5, y1: -0.79, xz: outline([[-2.15, 0.6], [-1.95, 1.2], [1.78, 1.2], [2.1, 0.6]]) },
  { y0: -0.79, y1: -0.09, xz: outline([[-2.275, 0.55], [-2, 1.8], [1.29, 1.8], [2.275, 0.65]]) },
  { y0: -0.09, y1: 0.3, xz: outline([[-2.16, 0.65], [-1.5, 1.4], [0.35, 1.45], [1.55, 1.05], [2.27, 0.55]]) },
  { y0: 0.3, y1: 0.58, xz: outline([[-1.62, 0.85], [0.8, 1.1], [2.1, 0.55]]) },
  { y0: 0.58, y1: 0.93, xz: outline([[-0.45, 0.4], [0.68, 1], [1.8, 0.4]]) },
])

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

// Below the boot stripe the stern rises clear of the drive train. Keep the
// transom, shaft supports and propeller tips inside the 5.9 m draft.
function underwaterHull(g: Geo) {
  const paint: RGB = [0.055, 0.105, 0.16]
  const point = (i: number, side: number, bottom: boolean) => {
    const [z, width, y, keel] = stations[i]
    return vert(g, side * (bottom ? keel : width), bottom ? y : -1, z, paint)
  }
  for (let i = 1; i < stations.length; i++) {
    const a = i - 1
    quad(g, point(a, 1, true), point(i, 1, true), point(i, -1, true), point(a, -1, true))
    const z = (stations[a][0] + stations[i][0]) / 2
    if (eclipse.bowZ.includes(z)) {
      tunnel(g, z, stations[a][1], stations[i][1], paint)
      continue
    }
    for (const side of [-1, 1]) {
      const start = side > 0 ? a : i, end = side > 0 ? i : a
      quad(g, point(start, side, true), point(start, side, false), point(end, side, false), point(end, side, true))
    }
  }
  for (const i of [0, stations.length - 1]) {
    const side = i === 0 ? -1 : 1
    quad(g, point(i, side, true), point(i, side, false), point(i, -side, false), point(i, -side, true))
  }
}

// Join a circular opening on each side to the edges of the tapered hull
// panel. The steel lip and inner wall are visible from either end.
function tunnel(g: Geo, z: number, aft: number, forward: number, paint: RGB) {
  const rings = [-1, 1].map(side => {
    const ring = []
    for (let i = 0; i < 12; i++) {
      // Rays through all four corners keep the rectangular perimeter closed.
      const angle = (i + 0.5) * Math.PI / 6
      const c = Math.cos(angle), s = Math.sin(angle)
      const m = Math.max(Math.abs(c), Math.abs(s))
      function at(dz: number, dy: number, color: RGB) {
        const width = aft + (forward - aft) * (dz + 4) / 8 - 1.5 * (2.45 - dy) / 4.9
        return vert(g, side * width, -3.45 + dy, z + dz, color)
      }
      ring.push({
        edge: at(4 * c / m, 2.45 * s / m, paint),
        rim: at(1.63 * c, 1.63 * s, paint),
        outer: at(1.63 * c, 1.63 * s, steel),
        inner: at(1.4 * c, 1.4 * s, steel),
        bore: at(1.4 * c, 1.4 * s, [0.11, 0.17, 0.21]),
      })
    }
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + side + ring.length) % ring.length]
      quad(g, a.rim, b.rim, b.edge, a.edge)
      quad(g, a.inner, b.inner, b.outer, a.outer)
    }
    return ring
  })
  const [right, left] = rings
  for (let i = 0; i < left.length; i++) {
    const j = (i + 1) % left.length
    quad(g, left[i].bore, right[i].bore, right[j].bore, left[j].bore)
  }
}

export function buildEclipse() {
  const g: Geo = { pos: [], col: [], idx: [] }
  underwaterHull(g)
  deck(g, yacht, [[-1, 0.93, 0], [0.3, 0.95, 0], [0.55, 0.96, 0],
    [5.7, 1, 0], [6, 1, 0]], [navy, navy, white, white, white], teak)
  for (let i = 0; i < 4; i++) {
    const y = 6 + 3.7 * i, w = 10.3 - i * 0.78
    const aft = -56 + i * 11, bow = 46 - i * 6
    deck(g, [[aft, w * 0.65], [aft + 5, w], [bow - 9, w], [bow, w * 0.53]],
      [[y, 1, 0], [y + 0.8, 1, 0], [y + 1, 1, 0], [y + 2.9, 0.93, -1],
        [y + 3, 1.02, 0], [y + 3.7, 1.02, 0]],
      [white, white, glass, glass, white, white], i === 3 ? white : teak)
  }
  for (const side of [-1, 1]) {
    // Raise the wing floor 8 cm above the overlapping deck at 17.10 m.
    // Equal depths here flicker as the boat rolls.
    addBox(g, side * 8.6, 17, 24, 5.2, 0.36, 4, white)
    const railX = side * 11.14
    for (const z of [22.06, 25.94]) {
      tube(g, railX, 17.18, z, railX, 18.05, z, 0.045, steel)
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
    for (let i = 5; i < yacht.length; i++) {
      const [a, w] = yacht[i - 1], [b, v] = yacht[i]
      const x = side * (w - 0.12), end = side * (v - 0.12)
      tube(g, x, 6.9, a, end, 6.9, b, 0.075, white, { sides: 4 })
      tube(g, x, 6.18, a, end, 6.18, b, 0.14, white, { sides: 4 })
      const posts = Math.ceil((b - a) / 5)
      for (let j = 0; j < posts; j++) {
        const f = j / posts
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
  // Fixed console shell. Only the pilot gets the live instruments.
  addBox(g, 0, -0.595, 1.41, 1.16, 0.23, 0.28, navy)
  const start = g.pos.length
  addBox(g, 0, 0, -26, 1200, 294, 48, steel)
  addBox(g, 0, 0, -4, 1170, 270, 7, navy)
  const point = new Vector3()
  for (let i = start; i < g.pos.length; i += 3) {
    point.fromArray(g.pos, i).applyMatrix4(consoleFace).toArray(g.pos, i)
  }
  return toMesh(g, 'Triton')
}
