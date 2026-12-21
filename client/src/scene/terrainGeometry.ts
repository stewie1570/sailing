import { buildTerrain } from './terrainGrid'
import * as THREE from 'three'
import type { MapData } from '../map/mapData'

/**
 * Builds an indexed grid over the whole map and displaces it on the CPU from the decoded heightmap.
 * Compute normals across the entire grid before splitting it so tile edges stay seamless.
 */
export function buildTerrainGeometry(map: MapData, segX: number, segZ: number) {
  const { heights } = buildTerrain(map, segX, segZ)
  const geo = new THREE.PlaneGeometry(map.worldWidth, map.worldDepth, segX, segZ)
  // PlaneGeometry lies in the XY plane facing +Z; rotate so it lies in XZ with +Y up. After rotation
  // the original +Y axis points to -Z (north), which matches image row 0 = north.
  geo.rotateX(-Math.PI / 2)
  const pos = geo.attributes.position as THREE.BufferAttribute
  const uv = geo.attributes.uv as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i)
    pos.setY(i, heights[i])
    // uv.v = 0 at the north edge (textures are loaded with flipY = false)
    uv.setXY(i, (x + map.worldWidth / 2) / map.worldWidth, (z + map.worldDepth / 2) / map.worldDepth)
  }
  pos.needsUpdate = true
  uv.needsUpdate = true
  geo.computeVertexNormals()
  return geo
}

/** Share all vertex attributes. Only the indices and culling bounds vary by tile. */
export function terrainTiles(grid: THREE.PlaneGeometry) {
  const { widthSegments: segX, heightSegments: segZ } = grid.parameters
  const tiles: THREE.BufferGeometry[] = []
  const indices = grid.getIndex()!.array
  const position = grid.getAttribute('position')
  const point = new THREE.Vector3()
  const size = Math.ceil(segX / 4)
  for (let z = 0; z < segZ; z += size) {
    for (let x = 0; x < segX; x += size) {
      const tile = new THREE.BufferGeometry()
      for (const [name, attribute] of Object.entries(grid.attributes)) tile.setAttribute(name, attribute)
      const bounds = new THREE.Box3()
      const endX = Math.min(x + size, segX)
      const endZ = Math.min(z + size, segZ)
      const index: number[] = []
      for (let row = z; row <= endZ; row++) {
        for (let col = x; col <= endX; col++) {
          bounds.expandByPoint(point.fromBufferAttribute(position, row * (segX + 1) + col))
        }
        if (row < endZ) {
          const start = (row * segX + x) * 6
          for (let i = start; i < start + (endX - x) * 6; i++) index.push(indices[i])
        }
      }
      tile.setIndex(index)
      tile.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere())
      tiles.push(tile)
    }
  }
  return tiles
}
