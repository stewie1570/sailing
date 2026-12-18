import * as THREE from 'three'
import { expect, it } from 'vitest'
import type { MapData } from '../map/mapData'
import { buildTerrainGeometry, terrainTiles } from './terrainGeometry'
import { buildLod, retarget } from './treeLod'

it('preserves every terrain triangle and bounds every referenced vertex, including partial tiles', () => {
  const map = { worldWidth: 100, worldDepth: 80, heightAt: Math.hypot } as MapData
  const grid = buildTerrainGeometry(map, 11, 7)
  const triangles = (geometry: THREE.BufferGeometry) => {
    const indices = geometry.index!.array
    const faces = []
    for (let i = 0; i < indices.length; i += 3) faces.push(indices.slice(i, i + 3).join(','))
    return faces
  }
  const tiles = terrainTiles(grid)
  expect(tiles.flatMap(triangles).sort()).toEqual(triangles(grid).sort())
  for (const tile of tiles) {
    for (const name of ['position', 'normal', 'uv']) expect(tile.attributes[name]).toBe(grid.attributes[name])
    for (const index of tile.index!.array) {
      const point = new THREE.Vector3().fromBufferAttribute(tile.attributes.position, index)
      expect(point.distanceTo(tile.boundingSphere!.center)).toBeLessThanOrEqual(tile.boundingSphere!.radius + 1e-8)
    }
  }
})

it('refreshes palm bounds when near and far instances swap within a tile', () => {
  const map = { trees: [[10, 10, 1], [1100, 10, 1], [-50, 10, 1]], heightAt: (_x: number, _z: number) => 0 } as MapData
  const { tiles } = buildLod(map, 1)
  expect(tiles).toHaveLength(2)
  const tile = tiles[0]
  for (const x of [10, 1100, 3000, 10]) {
    retarget(tile, new THREE.Vector3(x, 0, 10))
    expect(tile.near.count).toBe(x === 3000 ? 0 : 1)
    expect(tile.near.count + tile.far.count).toBe(2)
    for (const mesh of [tile.near, tile.far]) {
      expect(mesh.visible).toBe(mesh.count > 0)
      for (let i = 0; i < mesh.count; i++) {
        const matrix = new THREE.Matrix4()
        mesh.getMatrixAt(i, matrix)
        const sphere = mesh.geometry.boundingSphere!.clone().applyMatrix4(matrix)
        const bounds = mesh.boundingSphere!
        expect(bounds.center.distanceTo(sphere.center) + sphere.radius).toBeLessThanOrEqual(bounds.radius + 1e-6)
      }
    }
  }
})
