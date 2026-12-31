import { DROP_DISTANCE } from './boat/cradle'
import type { Pose } from './boat/physics'
import { harborPieces, type ChartSize } from './harborLayout'

export const LAUNCH_RADIUS = 120
type Point = Pick<Pose, 'x' | 'z'>

export interface YachtChart extends ChartSize {
  heightAt?: (x: number, z: number) => number
  buoys?: readonly Point[]
}

const OBSTACLE = 1
const VISITED = 2
const pools = new WeakMap<YachtChart, readonly Point[]>()

/** Equal-area grid, aligned with the lake's coarsest terrain mesh (about 31 m). */
export function diveSites(map: YachtChart): readonly Point[] {
  const cached = pools.get(map)
  if (cached) return cached
  if (!map.heightAt) return []
  const stride = 4
  const spacing = stride * map.metersPerPixel
  const cols = Math.floor(map.width / stride) + 1
  const rows = Math.floor(map.height / stride) + 1
  const west = -map.width * map.metersPerPixel / 2
  const north = -map.height * map.metersPerPixel / 2
  const depth = new Float32Array(cols * rows)
  const cells = new Uint8Array(cols * rows)

  // Leave enough water to turn the 162.5 m yacht and lower Triton astern.
  const margin = Math.ceil(DROP_DISTANCE / spacing)
  function exclude(i: number, j: number) {
    const left = Math.max(0, i - margin)
    const right = Math.min(cols, i + margin + 1)
    for (let row = Math.max(0, j - margin); row <= Math.min(rows - 1, j + margin); row++) {
      cells.fill(OBSTACLE, row * cols + left, row * cols + right)
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const d = -map.heightAt(west + i * spacing, north + j * spacing)
      depth[j * cols + i] = d
      if (d < 8 || i === 0 || j === 0 || i === cols - 1 || j === rows - 1) exclude(i, j)
    }
  }
  for (const buoy of map.buoys ?? []) {
    exclude(Math.round((buoy.x - west) / spacing), Math.round((buoy.z - north) / spacing))
  }
  for (const { x0, y0, x1, y1 } of harborPieces(map.metersPerPixel)) {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / stride))
    for (let k = 0; k <= steps; k++) {
      const x = x0 + (x1 - x0) * k / steps
      const y = y0 + (y1 - y0) * k / steps
      exclude(Math.round(x / stride), Math.round(y / stride))
    }
  }

  // Flood from known open water off West Harbor. Sheltered pockets separated
  // by land or a channel too tight for Eclipse stay out of the draw.
  const openWater = [178, 268]
  let start = -1
  let nearest = Infinity
  for (let index = 0; index < cells.length; index++) {
    if (cells[index]) continue
    const dx = (index % cols) * stride - openWater[0]
    const dz = Math.floor(index / cols) * stride - openWater[1]
    const distance = dx * dx + dz * dz
    if (distance < nearest) {
      start = index
      nearest = distance
    }
  }
  if (start < 0) return []
  const sites: Point[] = []
  const queue = [start]
  const edge = Math.round(LAUNCH_RADIUS / spacing)
  const edges = [edge, -edge, edge * cols, -edge * cols]
  const adjacent = [1, -1, cols, -cols]

  // A channel may be safe to sail through but too narrow to launch at the
  // edge of the ring. Require a deep, gently sloping bed at the landing.
  function suitable(index: number) {
    return depth[index] >= 15 &&
      edges.every(offset => cells[index + offset] !== OBSTACLE) &&
      adjacent.every(offset => Math.abs(depth[index + offset] - depth[index]) <= 3)
  }

  cells[start] = VISITED
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head]
    if (suitable(index)) {
      sites.push({ x: west + (index % cols) * spacing, z: north + Math.floor(index / cols) * spacing })
    }
    for (const offset of adjacent) {
      const next = index + offset
      if (cells[next]) continue
      cells[next] = VISITED
      queue.push(next)
    }
  }
  pools.set(map, sites)
  return sites
}
