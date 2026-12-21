import type { MapData } from '../map/mapData'

export interface Terrain {
  segX: number
  segZ: number
  nx: number
  worldWidth: number
  worldDepth: number
  heights: Float32Array
}

// Rendering and collision share one immutable height grid per active map quality.
const grids = new WeakMap<MapData, Terrain>()

export function buildTerrain(map: MapData, segX: number, segZ: number): Terrain {
  const cached = grids.get(map)
  if (cached && cached.segX === segX && cached.segZ === segZ) return cached
  const nx = segX + 1
  const nz = segZ + 1
  const heights = new Float32Array(nx * nz)
  for (let j = 0; j < nz; j++) {
    const z = (j / segZ - 0.5) * map.worldDepth
    for (let i = 0; i < nx; i++) {
      const x = (i / segX - 0.5) * map.worldWidth
      heights[j * nx + i] = map.heightAt(x, z)
    }
  }
  const grid = { segX, segZ, nx, worldWidth: map.worldWidth, worldDepth: map.worldDepth, heights }
  grids.set(map, grid)
  return grid
}

export function gridCoord(t: Terrain, x: number, z: number): [number, number] {
  const fx = Math.min(t.segX, Math.max(0, (x / t.worldWidth + 0.5) * t.segX))
  const fz = Math.min(t.segZ, Math.max(0, (z / t.worldDepth + 0.5) * t.segZ))
  return [fx, fz]
}

/** Height of the rendered terrain mesh. Matches PlaneGeometry's triangle split. */
export function terrainMeshHeight(t: Terrain, x: number, z: number): number {
  const [fx, fz] = gridCoord(t, x, z)
  let i = Math.floor(fx)
  let j = Math.floor(fz)
  if (i >= t.segX) i = t.segX - 1
  if (j >= t.segZ) j = t.segZ - 1
  const tx = fx - i
  const tz = fz - j
  const nx = t.nx
  const h = t.heights
  const a = h[j * nx + i]
  const d = h[j * nx + i + 1]
  const b = h[(j + 1) * nx + i]
  const c = h[(j + 1) * nx + i + 1]
  if (tx + tz <= 1) return a * (1 - tx - tz) + b * tz + d * tx
  return b * (1 - tx) + c * (tx + tz - 1) + d * (1 - tz)
}
