import * as THREE from 'three'
import type { MapData } from '../map/mapData'
import { terrainMeshHeight, type Terrain } from './terrainGrid'
import { FERRY_BEAM, FERRY_LOA, MOTOR_BEAM, MOTOR_LOA, SAIL_BEAM, SAIL_LOA, type VesselKind } from './boat/vessel'

const WALK = 14
const FINGER = 8.5
/** Painted chart. Ferry landings are sized in metres and placed in these pixels. */
export const CHART_MPP = 7.766666666666667

type Kind = 'mole' | 'deck' | 'finger'

interface Segment {
  x0: number
  y0: number
  x1: number
  y1: number
  thickness: number
  kind: Kind
}

/**
 * Which coplanar deck wins the depth test. Fingers run across a walkway or a
 * quay lip, and mole arms cross at the corners. Those shared tops used to
 * flicker. Seam 1 is drawn with a depth offset so the seam 0 piece stays put.
 */
export type DeckSeam = 0 | 1

interface Comb {
  /** The shore walk leaves this end of the main deck, running north or south. */
  shore: { end: 'start' | 'finish'; y: number }
  x0: number
  y0: number
  x1: number
  y1: number
  spacing: number
  length: number
  inset: number
  sides: (1 | -1)[]
}

const MARINAS: { segments: Segment[]; combs: Comb[]; beacon: [number, number]; basin: [number, number] }[] = [
  {
    basin: [110, 242],
    beacon: [132, 208],
    // Traced from the painted west basin. The north arm and its hook, then the
    // south breakwater, with the two finger rows sitting in the slips.
    segments: [
      { x0: 92, y0: 207, x1: 136, y1: 207, thickness: 34, kind: 'mole' },
      { x0: 132, y0: 207, x1: 134, y1: 224, thickness: 30, kind: 'mole' },
      { x0: 98, y0: 274, x1: 124, y1: 278, thickness: 30, kind: 'mole' },
      { x0: 124, y0: 278, x1: 150, y1: 266, thickness: 28, kind: 'mole' },
    ],
    combs: [
      { x0: 98, y0: 227, x1: 124, y1: 227, shore: { end: 'start', y: 210 }, spacing: 4.4, length: 5.2, inset: 3.6, sides: [1, -1] },
      { x0: 96, y0: 252, x1: 119, y1: 253, shore: { end: 'start', y: 272 }, spacing: 4.4, length: 5.6, inset: 3.6, sides: [1, -1] },
    ],
  },
  {
    basin: [876, 534],
    beacon: [820, 506],
    segments: [
      { x0: 816, y0: 498, x1: 828, y1: 516, thickness: 32, kind: 'mole' },
      { x0: 848, y0: 500, x1: 902, y1: 498, thickness: 26, kind: 'mole' },
      { x0: 904, y0: 502, x1: 908, y1: 556, thickness: 22, kind: 'mole' },
      { x0: 844, y0: 568, x1: 904, y1: 566, thickness: 30, kind: 'mole' },
    ],
    combs: [
      { x0: 846, y0: 523, x1: 882, y1: 523, shore: { end: 'finish', y: 500 }, spacing: 4.6, length: 5.4, inset: 3.8, sides: [1, -1] },
      { x0: 846, y0: 547, x1: 882, y1: 547, shore: { end: 'finish', y: 565 }, spacing: 4.6, length: 5.4, inset: 3.8, sides: [1, -1] },
    ],
  },
  {
    // The west shore of the large central island. Keep the middle of the
    // basin open for ferries to back out and turn toward the entrance.
    basin: [345, 385],
    beacon: [342, 370],
    segments: [
      { x0: 376, y0: 365, x1: 342, y1: 365, thickness: 28, kind: 'mole' },
      { x0: 342, y0: 365, x1: 342, y1: 371, thickness: 26, kind: 'mole' },
      { x0: 380, y0: 396, x1: 385, y1: 421, thickness: 26, kind: 'mole' },
      { x0: 385, y0: 421, x1: 338, y1: 421, thickness: 28, kind: 'mole' },
    ],
    combs: [
      { x0: 335, y0: 405, x1: 372, y1: 405, shore: { end: 'finish', y: 390 }, spacing: 4.4, length: 5.2, inset: 5, sides: [1, -1] },
    ],
  },
]

// Follow the full breakwaters so fenders stay out while alongside.
export const HARBOR_LIMITS = [
  // West entrance runs from the north hook to the south arm.
  [
    [73, 207], [136, 207], [134, 224], [146, 252], [150, 266], [124, 278], [98, 274],
    // The southwest cove extends behind the ferry quay.
    [56, 256], [55, 240], [70, 238],
  ],
  // East entrance runs from the hook to the south quay.
  [[816, 498], [904, 498], [914, 508], [914, 556], [904, 566], [844, 568], [828, 516]],
  // Island Harbor opens west between the beacon and the south arm.
  [[342, 365], [376, 365], [385, 421], [338, 421], [342, 371]],
] as const

function insidePolygon(x: number, y: number, poly: readonly (readonly [number, number])[]) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0]
    const yi = poly[i][1]
    const xj = poly[j][0]
    const yj = poly[j][1]
    const cross = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi
    if (cross) inside = !inside
  }
  return inside
}

/** True when this world position is in a marina basin. The open lake is not a harbor. */
export function inHarbor(map: MapData, x: number, z: number) {
  const [px, py] = map.toPixel(x, z)
  for (const basin of HARBOR_LIMITS) {
    if (insidePolygon(px, py, basin)) return true
  }
  return false
}

function sideToward(comb: Comb, tx: number, ty: number): 1 | -1 {
  const dx = comb.x1 - comb.x0
  const dy = comb.y1 - comb.y0
  const mx = (comb.x0 + comb.x1) / 2
  const my = (comb.y0 + comb.y1) / 2
  const dot = -dy * (tx - mx) + dx * (ty - my)
  return dot >= 0 ? 1 : -1
}

export interface HarborPiece {
  /** Chart pixels. Row 0 is north. */
  x0: number
  y0: number
  x1: number
  y1: number
  /** Metres across the piece. */
  thickness: number
  kind: Kind
  /** Index into the marina list. Matches the order of the chart harbors. */
  harbor: number
  /** A sail finger a sloop can lie against. Linkspan wings are not slips. */
  slip?: 'sail'
  /** Quay, raised lip or side wall built for a ferry landing. */
  ferryTerminal?: Terminal
  yachtPier?: 'berth' | 'access'
  /** 0 keeps the surface. 1 gives way where another dock crosses it. */
  seam: DeckSeam
}

interface FingerSpot {
  /** Walkway end of the finger, chart pixels. */
  bx: number
  by: number
  /** Tip, chart pixels. */
  tx: number
  ty: number
  /** Unit normal from the walkway toward the tip, chart axes. */
  nx: number
  ny: number
  side: 1 | -1
}

interface CombFrame {
  ux: number
  uy: number
  nx: number
  ny: number
  len: number
  sides: (1 | -1)[]
  along: number[]
}

function combFrame(comb: Comb, basin: [number, number]): CombFrame {
  const dx = comb.x1 - comb.x0
  const dy = comb.y1 - comb.y0
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const sides = comb.sides.length === 1 ? [sideToward(comb, basin[0], basin[1])] : comb.sides
  const along: number[] = []
  for (let d = comb.inset; d <= len - comb.inset + 0.01; d += comb.spacing) along.push(d)
  return { ux, uy, nx: -uy, ny: ux, len, sides, along }
}

function combFingers(comb: Comb, basin: [number, number]): FingerSpot[] {
  const frame = combFrame(comb, basin)
  const out: FingerSpot[] = []
  for (const d of frame.along) {
    const bx = comb.x0 + frame.ux * d
    const by = comb.y0 + frame.uy * d
    for (const side of frame.sides) {
      out.push({
        bx,
        by,
        tx: bx + frame.nx * side * comb.length,
        ty: by + frame.ny * side * comb.length,
        nx: frame.nx * side,
        ny: frame.ny * side,
        side,
      })
    }
  }
  return out
}

/**
 * End-on linkspan. `ax, ay` is the direction a ferry approaches from, in chart
 * pixels (unit). Slips sit in a row along `bx, by`. Sizes are metres.
 */
interface Terminal {
  id: string
  /** Same index as the marina this landing sits in. */
  harbor: number
  x: number
  y: number
  ax: number
  ay: number
  bx: number
  by: number
  count: number
  clearWidth: number
  clearLength: number
  wall: number
}

const FERRY_CLEAR_W = 18
const FERRY_CLEAR_L = 56
const FERRY_WALL = 8

/**
 * Where the shore laps over a quay, a short lip on the water side of that
 * stretch only. The rest of the quay stays put. The lip reaches just past
 * the beach so a hull meets the dock before the bank.
 */
const QUAY_LIPS: { id: string; from: number; to: number; extra: number }[] = [
  { id: 'west', from: -80, to: -22, extra: 10 },
  { id: 'east', from: 132, to: 156, extra: 10 },
  { id: 'island', from: -39, to: 39, extra: 16 },
]

function quayLip(id: string, along: number, pad = 0) {
  let extra = 0
  for (const lip of QUAY_LIPS) {
    if (lip.id === id && along >= lip.from - pad && along <= lip.to + pad) extra = Math.max(extra, lip.extra)
  }
  return extra
}

/**
 * Each quay runs along the shore opposite the inlet. The ferry
 * approaches from the water inside the basin.
 */
const TERMINALS: Terminal[] = [
  {
    id: 'west',
    harbor: 0,
    x: 77,
    y: 227,
    ax: 0.9554,
    ay: 0.2953,
    bx: -0.2953,
    by: 0.9554,
    count: 7,
    clearWidth: FERRY_CLEAR_W,
    clearLength: FERRY_CLEAR_L,
    wall: FERRY_WALL,
  },
  {
    id: 'east',
    harbor: 1,
    x: 905,
    y: 529,
    ax: -0.9973,
    ay: 0.0739,
    bx: 0.0739,
    by: 0.9973,
    count: 15,
    clearWidth: FERRY_CLEAR_W,
    clearLength: FERRY_CLEAR_L,
    wall: FERRY_WALL,
  },
  {
    id: 'island',
    harbor: 2,
    x: 363.5,
    y: 386,
    ax: -1,
    ay: 0,
    bx: 0,
    by: 1,
    count: 3,
    clearWidth: FERRY_CLEAR_W,
    clearLength: FERRY_CLEAR_L,
    wall: FERRY_WALL,
  },
]

function terminalPieces(terminal: Terminal, mpp: number): HarborPiece[] {
  const pitch = terminal.clearWidth + terminal.wall
  const span = terminal.count * pitch + terminal.wall
  const headMetres = span - 6
  const wingMetres = terminal.clearLength - 1.5
  const px = (metres: number) => metres / mpp
  const headHalf = px(headMetres) / 2
  const out: HarborPiece[] = [{
    x0: terminal.x - terminal.bx * headHalf,
    y0: terminal.y - terminal.by * headHalf,
    x1: terminal.x + terminal.bx * headHalf,
    y1: terminal.y + terminal.by * headHalf,
    thickness: terminal.wall,
    kind: 'deck',
    harbor: terminal.harbor,
    seam: 0,
  }]
  for (const lip of QUAY_LIPS) {
    if (lip.id !== terminal.id) continue
    // The collision box adds 6 m of length, so the drawn line is that much shorter.
    const mid = (lip.from + lip.to) / 2
    const half = px(lip.to - lip.from - 6) / 2
    const shift = px(terminal.wall / 2 + lip.extra / 2)
    const cx = terminal.x + terminal.bx * px(mid) + terminal.ax * shift
    const cy = terminal.y + terminal.by * px(mid) + terminal.ay * shift
    out.push({
      x0: cx - terminal.bx * half,
      y0: cy - terminal.by * half,
      x1: cx + terminal.bx * half,
      y1: cy + terminal.by * half,
      thickness: lip.extra,
      kind: 'deck',
      harbor: terminal.harbor,
      seam: 0,
    })
  }
  const along = px(terminal.wall / 2 + terminal.clearLength / 2)
  const wingHalf = px(wingMetres) / 2
  for (let i = 0; i <= terminal.count; i++) {
    const offset = (i - terminal.count / 2) * pitch
    const cx = terminal.x + terminal.bx * px(offset) + terminal.ax * along
    const cy = terminal.y + terminal.by * px(offset) + terminal.ay * along
    out.push({
      x0: cx - terminal.ax * wingHalf,
      y0: cy - terminal.ay * wingHalf,
      x1: cx + terminal.ax * wingHalf,
      y1: cy + terminal.ay * wingHalf,
      thickness: terminal.wall,
      kind: 'finger',
      harbor: terminal.harbor,
      seam: 1,
    })
  }
  for (const piece of out) piece.ferryTerminal = terminal
  return out
}

// T-head piers run north-south in deep water outside the north arms.
// The access walks land on the breakwaters, clear of the buoyed approaches.
const YACHT_PIERS = [
  { x: 149, y: 213, arm: 133, lake: 1, offshore: 55 },
  { x: 796, y: 504, arm: 820, lake: -1, offshore: 55 },
  // The pilot ship must pass west of the small island north of this pier.
  { x: 330, y: 365, arm: 342, lake: -1, offshore: 155 },
]
const PIER_LENGTH = 224
const PIER_WIDTH = 14

/** The 3D model, collision and chart share these docks and breakwaters. */
export function harborPieces(metersPerPixel = CHART_MPP): HarborPiece[] {
  const out: HarborPiece[] = []
  MARINAS.forEach((marina, harbor) => {
    // Neighbouring arms share a corner. Alternating seams keeps one top continuous.
    marina.segments.forEach((seg, index) => {
      out.push({ ...seg, harbor, seam: index % 2 === 0 ? 0 : 1 })
    })
    const pier = YACHT_PIERS[harbor]
    const half = PIER_LENGTH / (2 * metersPerPixel)
    out.push({ x0: pier.x, y0: pier.y - half, x1: pier.x, y1: pier.y + half,
      thickness: PIER_WIDTH, harbor, kind: 'deck', yachtPier: 'berth', seam: 0 })
    out.push({ x0: pier.arm, y0: pier.y, x1: pier.x, y1: pier.y,
      thickness: 7, harbor, kind: 'deck', yachtPier: 'access', seam: 1 })
    for (const comb of marina.combs) {
      out.push({ x0: comb.x0, y0: comb.y0, x1: comb.x1, y1: comb.y1, thickness: WALK, kind: 'deck', harbor, seam: 0 })
      // Leave a fairway behind the rows for ferries to turn out of their slips.
      const start = comb.shore.end === 'start'
      const x = start ? comb.x0 : comb.x1
      out.push({ x0: x, y0: start ? comb.y0 : comb.y1, x1: x, y1: comb.shore.y, thickness: 6, kind: 'deck', harbor, seam: 1 })
      for (const finger of combFingers(comb, marina.basin)) {
        out.push({
          x0: finger.bx,
          y0: finger.by,
          x1: finger.tx,
          y1: finger.ty,
          thickness: FINGER,
          kind: 'finger',
          harbor,
          slip: 'sail',
          seam: 1,
        })
      }
    }
  })
  for (const terminal of TERMINALS) out.push(...terminalPieces(terminal, metersPerPixel))
  return out
}

export interface Slip {
  id: string
  kind: VesselKind
  /** Chart-pixel centre of the hull when it is lying in the slip. */
  px: number
  py: number
  /** World yaw. The bow points out of a sail slip, and into a ferry linkspan. */
  yaw: number
  /** Clear water, metres. Long enough and wide enough for that hull. */
  length: number
  width: number
}

function bowYaw(nx: number, ny: number) {
  // Bow world (sin yaw, cos yaw) follows a chart direction: +x east, +y south.
  return Math.atan2(nx, ny)
}

/** Yacht berths are alongside the outer piers. Sailboats and ferries use inner slips. */
export function berths(metersPerPixel = CHART_MPP): Slip[] {
  const out: Slip[] = YACHT_PIERS.map(({ x, y, lake }, i) => ({
    id: 'eclipse-' + i, kind: 'eclipse',
    px: x + lake * (PIER_WIDTH / 2 + 11.2 + 1) / metersPerPixel,
    py: y, yaw: 0, length: PIER_LENGTH, width: 32,
  }))
  for (const marina of MARINAS) {
    marina.combs.forEach((comb, combIndex) => {
      const frame = combFrame(comb, marina.basin)
      const width = comb.spacing * metersPerPixel - FINGER
      const length = comb.length * metersPerPixel
      frame.sides.forEach((side, sideIndex) => {
        const spots = frame.along
        for (let i = 0; i < spots.length - 1; i++) {
          const d = (spots[i] + spots[i + 1]) / 2
          const bx = comb.x0 + frame.ux * d
          const by = comb.y0 + frame.uy * d
          const reach = comb.length * 0.55
          const nx = frame.nx * side
          const ny = frame.ny * side
          out.push({
            id: `sail-${comb.x0}-${comb.y0}-${sideIndex}-${i}-${combIndex}`,
            kind: 'sail',
            px: bx + nx * reach,
            py: by + ny * reach,
            yaw: bowYaw(nx, ny),
            length,
            width,
          })
        }
      })
    })
  }
  const pitch = FERRY_CLEAR_W + FERRY_WALL
  for (const terminal of TERMINALS) {
    for (let i = 0; i < terminal.count; i++) {
      const metres = (i - (terminal.count - 1) / 2) * pitch
      const offset = metres / metersPerPixel
      const reach = (terminal.wall / 2 + terminal.clearLength / 2 + quayLip(terminal.id, metres, 8)) / metersPerPixel
      out.push({
        id: `ferry-${terminal.id}-${i}`,
        kind: 'ferry',
        px: terminal.x + terminal.bx * offset + terminal.ax * reach,
        py: terminal.y + terminal.by * offset + terminal.ay * reach,
        // Made fast bow-in: the bow points at the linkspan, opposite the approach.
        yaw: bowYaw(-terminal.ax, -terminal.ay),
        length: terminal.clearLength,
        width: terminal.clearWidth,
      })
    }
  }
  return out
}

export function berthsFor(kind: VesselKind, metersPerPixel = CHART_MPP): Slip[] {
  if (kind === 'motor') return berthsFor('sail', metersPerPixel).map(berth => ({ ...berth, kind }))
  return berths(metersPerPixel).filter((berth) => berth.kind === kind)
}

/**
 * One slip of this class. Challenges draw from this so a sloop is not sent to
 * a linkspan, and a ferry is not sent into a finger gap.
 */
export function randomBerth(kind: VesselKind, random: () => number = Math.random, metersPerPixel = CHART_MPP): Slip {
  const list = berthsFor(kind, metersPerPixel)
  const index = Math.min(list.length - 1, Math.max(0, Math.floor(random() * list.length)))
  return list[index]
}

/** The slip is big enough for that hull, with water left on every side. */
export function berthFits(berth: Slip) {
  if (berth.kind === 'eclipse') return berth.length >= 162.5 + 4 && berth.width >= 22.4 + 4
  if (berth.kind === 'motor') return berth.length >= MOTOR_LOA + 4 && berth.width >= MOTOR_BEAM + 4
  if (berth.kind === 'ferry') return berth.length >= FERRY_LOA + 4 && berth.width >= FERRY_BEAM + 4
  return berth.length >= SAIL_LOA + 4 && berth.width >= SAIL_BEAM + 4
}

/**
 * A dock a hull stops against. Local +X runs along the piece. Fingers run
 * from the walkway toward the tip. A linkspan head runs along the row of slips.
 */
export interface Berth {
  harbor: number
  name: string
  x: number
  z: number
  y: number
  rotationY: number
  length: number
  height: number
  thickness: number
}

export interface ChartSize {
  metersPerPixel: number
  width: number
  height: number
  harbors?: readonly { name: string }[]
}

function pieceBerth(seg: HarborPiece, map: ChartSize, lengthBonus: number): Berth | null {
  const dx = seg.x1 - seg.x0
  const dy = seg.y1 - seg.y0
  const lenPx = Math.hypot(dx, dy)
  if (lenPx < 0.4) return null
  const m = map.metersPerPixel
  const cx = (seg.x0 + seg.x1) / 2
  const cy = (seg.y0 + seg.y1) / 2
  return {
    harbor: seg.harbor,
    name: map.harbors?.[seg.harbor]?.name ?? 'Harbor',
    x: (cx - map.width / 2) * m,
    z: (cy - map.height / 2) * m,
    y: 0.2,
    rotationY: -Math.atan2(dy, dx),
    length: lenPx * m + lengthBonus,
    height: 0.7,
    thickness: seg.thickness,
  }
}

/** Only the long T-heads count for a cruise, never their access walks. */
export function yachtBerths(map: ChartSize) {
  const out: (Berth & { lake: number; offshore: number })[] = []
  for (const seg of harborPieces(map.metersPerPixel)) {
    if (seg.yachtPier !== 'berth') continue
    const berth = pieceBerth(seg, map, 0)
    const { lake, offshore } = YACHT_PIERS[seg.harbor]
    if (berth) out.push({ ...berth, lake, offshore })
  }
  return out
}

/** Finger pontoons a sloop can lie alongside. Same world box as the finger meshes. */
export function fingerBerths(map: ChartSize): Berth[] {
  const out: Berth[] = []
  for (const seg of harborPieces(map.metersPerPixel)) {
    if (seg.slip !== 'sail') continue
    const berth = pieceBerth(seg, map, 1.5)
    if (berth) out.push(berth)
  }
  return out
}

/**
 * The linkspan head of each ferry slip. The hull noses up to this face.
 * One per pocket, so a challenge can pick a single berth in any basin.
 */
export function linkspanBerths(map: ChartSize): Berth[] {
  const out: Berth[] = []
  const m = map.metersPerPixel
  const pitch = FERRY_CLEAR_W + FERRY_WALL
  for (const terminal of TERMINALS) {
    for (let i = 0; i < terminal.count; i++) {
      const offset = (i - (terminal.count - 1) / 2) * pitch
      const extra = quayLip(terminal.id, offset, 8)
      const hx = terminal.x + terminal.bx * (offset / m) + terminal.ax * (extra / 2 / m)
      const hy = terminal.y + terminal.by * (offset / m) + terminal.ay * (extra / 2 / m)
      out.push({
        harbor: terminal.harbor,
        name: map.harbors?.[terminal.harbor]?.name ?? 'Harbor',
        x: (hx - map.width / 2) * m,
        z: (hy - map.height / 2) * m,
        y: 0.2,
        rotationY: -Math.atan2(terminal.by, terminal.bx),
        length: terminal.clearWidth,
        height: 0.7,
        thickness: terminal.wall + extra,
      })
    }
  }
  return out
}

export interface DockBox {
  /** Centre, in world metres. Local +X runs along the length. */
  x: number
  z: number
  y: number
  rotationY: number
  length: number
  height: number
  thickness: number
  kind: Kind
  ferryTerminal?: Terminal
  yachtPier?: 'berth' | 'access'
  /** 0 draws in front of a crossing dock. 1 is the piece that gives way. */
  seam: DeckSeam
}

/** World-space dock, walkway and finger boxes. Shared by the harbour meshes and the boat collision. */
export function dockBoxes(map: MapData): DockBox[] {
  const out: DockBox[] = []
  const m = map.metersPerPixel
  for (const seg of harborPieces(map.metersPerPixel)) {
    const dx = seg.x1 - seg.x0
    const dy = seg.y1 - seg.y0
    const lenPx = Math.hypot(dx, dy)
    if (lenPx < 0.4) continue
    const length = lenPx * m + (seg.yachtPier ? 0 : seg.kind === 'finger' ? 1.5 : 6)
    const mole = seg.kind === 'mole'
    // Keep all deck tops at their original elevations. Stone arms are solid
    // down to the chart floor, with room to dive between the timber piles.
    const bottom = mole ? -64 : seg.yachtPier === 'berth' ? -1.1 : -0.55
    const cx = (seg.x0 + seg.x1) / 2
    const cy = (seg.y0 + seg.y1) / 2
    out.push({
      x: (cx - map.width / 2) * m,
      z: (cy - map.height / 2) * m,
      y: bottom,
      rotationY: -Math.atan2(dy, dx),
      length,
      height: (mole ? 2.8 : 0.9) - bottom,
      thickness: seg.thickness,
      kind: seg.kind,
      ferryTerminal: seg.ferryTerminal,
      yachtPier: seg.yachtPier,
      seam: seg.seam,
    })
  }
  return out
}

/** Extend each post to the rendered bed. The exposed portion still defines
 * the line tie-off point and lamp height independently of the water depth. */
export function pileBase(pile: DockPile, terrain: Terrain) {
  return Math.min(pile.dock.y, terrainMeshHeight(terrain, pile.x, pile.z) - 0.65)
}

/** The bottom cap (last cylinder group) is buried in the lakebed. */
export function pileGeometry() {
  const geometry = new THREE.CylinderGeometry(0.94, 1, 1, 6, 1)
  geometry.setDrawRange(0, geometry.groups[2].start)
  return geometry.translate(0, 0.5, 0)
}

const PILE_SPACING = 16
const PILE_END_INSET = 2.4
/** Planks left between the biggest post and the dock face. */
const PILE_RIM = 0.42
const PILE_SINK = 0.14
const PILE_ABOVE = 1.22
/** Largest radius a pile is given. The inset uses this so a fat post still fits. */
const PILE_RADIUS_MAX = 0.44
const PILE_CLEAR = 1.15

export interface DockPile {
  dock: DockBox
  lamp: boolean
  x: number
  z: number
  /** Base of the exposed cap, sunk a little into the deck. */
  y: number
  rotationY: number
  /** Cylinder radius in metres. The mesh is authored at radius 1. */
  radius: number
  height: number
}

function pileJitter(x: number, z: number) {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453
  return n - Math.floor(n)
}

export function dockPiles(boxes: readonly DockBox[]): DockPile[] {
  const piles: DockPile[] = []
  const taken: { x: number; z: number }[] = []
  const cell = 2
  const grid = new Map<string, number[]>()
  const crowded = (x: number, z: number) => {
    const cx = Math.floor(x / cell)
    const cz = Math.floor(z / cell)
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const bucket = grid.get(`${ix},${iz}`)
        if (!bucket) continue
        for (const index of bucket) {
          const other = taken[index]
          const dx = other.x - x
          const dz = other.z - z
          if (dx * dx + dz * dz < PILE_CLEAR * PILE_CLEAR) return true
        }
      }
    }
    return false
  }
  const claim = (x: number, z: number) => {
    const index = taken.push({ x, z }) - 1
    const key = `${Math.floor(x / cell)},${Math.floor(z / cell)}`
    const bucket = grid.get(key)
    if (bucket) bucket.push(index)
    else grid.set(key, [index])
  }

  for (const box of boxes) {
    if (box.kind === 'mole') continue
    if (box.length < 2 || box.thickness < 2) continue
    const halfAcross = box.thickness / 2 - (PILE_RIM + PILE_RADIUS_MAX)
    if (halfAcross < PILE_RADIUS_MAX) continue
    const rows = halfAcross > PILE_RADIUS_MAX + 0.6 ? [-halfAcross, halfAcross] : [0]
    const inset = Math.min(PILE_END_INSET, Math.max(PILE_RADIUS_MAX + PILE_RIM, box.length * 0.22))
    const usable = box.length - inset * 2
    const gaps = usable < PILE_SPACING ? 0 : Math.round(usable / PILE_SPACING)
    const c = Math.cos(box.rotationY)
    const s = Math.sin(box.rotationY)
    // Project the approach onto the quay's local +Z. Quays face
    // different ways. Keep the back row and both rows along each side wall.
    const terminal = box.ferryTerminal
    const rampSide = terminal && box.kind === 'deck' ? terminal.ax * s + terminal.ay * c : 0
    const deckTop = box.y + box.height
    for (let i = 0; i <= gaps; i++) {
      const lx = gaps === 0 ? 0 : -usable / 2 + (usable / gaps) * i
      for (const lz of rows) {
        if (lz * rampSide > 0) continue
        const x = box.x + lx * c + lz * s
        const z = box.z - lx * s + lz * c
        if (crowded(x, z)) continue
        claim(x, z)
        const jitter = pileJitter(x, z)
        const above = PILE_ABOVE + jitter * 0.28
        piles.push({
          dock: box,
          // One warm post cap at each finger tip. Stagger the lights along
          // the main walkways, using the back row on the ferry quays.
          lamp: box.kind === 'finger'
            ? i === gaps && lz === rows[0]
            : i % 2 === 0 && (rampSide !== 0 || lz === rows[0]),
          x,
          z,
          y: deckTop - PILE_SINK,
          rotationY: box.rotationY,
          radius: 0.32 + pileJitter(z, x) * 0.12,
          height: above + PILE_SINK,
        })
      }
    }
  }
  return piles
}

export function chartToWorld(map: ChartSize, px: number, py: number, y = 0) {
  const m = map.metersPerPixel
  return new THREE.Vector3((px - map.width / 2) * m, y, (py - map.height / 2) * m)
}

/** Beacon bases, in chart pixels. The column stands on the mole head. */
export const BEACONS: [number, number][] = MARINAS.map((h) => h.beacon)

/**
 * Unit cylinder (radius 1 at the base, 0.7 at the top, height 1) scaled into the column and the lamp.
 * World radius is the unit radius times `xz`.
 */
export const BEACON_COLUMN = { radiusBottom: 1, radiusTop: 0.7, baseY: 2.6, height: 11, xz: 3.2 }
export const BEACON_LAMP = { radiusBottom: 1, radiusTop: 0.7, baseY: 13.6, height: 2.2, xz: 2.4 }

const TOWNS = [
  { x0: 46, y0: 176, x1: 80, y1: 238, step: 9 },
  { x0: 926, y0: 508, x1: 972, y1: 570, step: 9.5 },
]

export interface TownBuilding {
  k: number
  x: number
  z: number
  /** World y of the stone base. Already sunk into the slope. */
  ground: number
  rotationY: number
  w: number
  d: number
  /** Whitewash storey above the stone, metres. */
  h: number
  /** Stone plinth, metres. On a hillside it runs down to the low corner. */
  stone: number
  shed: boolean
}

/** How far the wall mesh is sunk into the ground so the foundation doesn't float. */
export const BUILDING_SINK = 0.3
/** Stone left showing above the uphill ground, so the plaster starts clear of the hill. */
const STONE_COURSE = 0.7
/** Cap on how far a foundation chases the downhill corner. Steeper than this stays in the hill. */
const SLOPE_CAP = 14

/**
 * A level floor on a slope. The base stays with the low corner and the stone
 * tops out just above the high corner, so the downhill wall is masonry instead
 * of a gap. `low` below the water stops at the waterline.
 */
export function houseSeat(low: number, high: number, storey: number) {
  const floor = Math.max(Math.min(low, high), -0.2)
  const crest = Math.max(low, high)
  const drop = Math.min(Math.max(crest - floor, 0), SLOPE_CAP)
  const ground = crest - drop - BUILDING_SINK
  const stone = drop + BUILDING_SINK + STONE_COURSE
  return { ground, stone, eave: ground + stone + storey }
}
/** ConeGeometry radius of the hip roof, in the unscaled mesh. */
export const ROOF_CONE_RADIUS = 0.72
export const ROOF_PAD = 1.08

export function roofHeight(shed: boolean, k: number) {
  return (shed ? 3.6 : 2.8) * (1 - ((k >> 2) % 4) * 0.08)
}

/** Rise per horizontal metre around a point. */
function slopeRise(map: MapData, x: number, z: number) {
  const step = 7
  const hx = map.heightAt(x + step, z) - map.heightAt(x - step, z)
  const hz = map.heightAt(x, z + step) - map.heightAt(x, z - step)
  return Math.hypot(hx, hz) / (step * 2)
}

/** Long axis along the contour, so the front of the cottage faces downhill. */
function contourYaw(map: MapData, x: number, z: number, jitter: number) {
  const step = 7
  const hx = map.heightAt(x + step, z) - map.heightAt(x - step, z)
  const hz = map.heightAt(x, z + step) - map.heightAt(x, z - step)
  if (hx * hx + hz * hz < 0.25) return jitter
  const len = Math.hypot(hx, hz)
  // Contour is the uphill gradient turned a quarter turn.
  const cx = -hz / len
  const cz = hx / len
  return Math.atan2(-cz, cx) + jitter * 0.5
}

/** Lowest and highest ground under the footprint. The heightmap is smooth, so a 3×3 grid is enough. */
function footprintRange(map: MapData, x: number, z: number, rotationY: number, w: number, d: number) {
  const c = Math.cos(rotationY)
  const s = Math.sin(rotationY)
  let low = Infinity
  let high = -Infinity
  for (const lx of [-0.5, 0, 0.5]) {
    for (const lz of [-0.5, 0, 0.5]) {
      const h = map.heightAt(x + lx * w * c + lz * d * s, z - lx * w * s + lz * d * c)
      if (h < low) low = h
      if (h > high) high = h
    }
  }
  return { low, high }
}

/** Shore buildings. The same list drives the meshes and the collision boxes. */
export function townBuildings(map: MapData): TownBuilding[] {
  const out: TownBuilding[] = []
  let k = 0
  for (const town of TOWNS) {
    for (let py = town.y0; py <= town.y1; py += town.step) {
      for (let px = town.x0; px <= town.x1; px += town.step) {
        const jx = px + ((k * 5) % 4) * 0.45
        const jz = py + ((k * 3) % 5) * 0.35
        const c = chartToWorld(map, jx, jz, 0)
        const center = map.heightAt(c.x, c.z)
        if (center < 0.5 || !map.isLand(c.x, c.z)) { k++; continue }
        const shed = k % 8 === 0
        const w = (shed ? 22 : 12) + (k % 3) * 3
        // A steep face gets a shallower plan, so the downhill stone stays a
        // ground storey instead of a tower. The long wall still follows the hill.
        const rise = slopeRise(map, c.x, c.z)
        const fullD = (shed ? 14 : 8) + ((k * 7) % 4) * 2
        const d = rise > 0.05 ? Math.min(fullD, Math.max(3.8, 2.2 / rise)) : fullD
        const h = (shed ? 7 : 4.5) + (k % 3) * 1.4
        const rotationY = contourYaw(map, c.x, c.z, ((k * 37) % 9 - 4) * 0.08)
        const slope = footprintRange(map, c.x, c.z, rotationY, w, d)
        const seat = houseSeat(slope.low, slope.high, h)
        out.push({
          k,
          x: c.x,
          z: c.z,
          ground: seat.ground,
          rotationY,
          w,
          d,
          h,
          stone: seat.stone,
          shed,
        })
        k++
      }
    }
  }
  return out
}
