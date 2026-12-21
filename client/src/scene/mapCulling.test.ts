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
  const map = { worldWidth: 4000, worldDepth: 2000, trees: [[10, 10, 1], [1100, 10, 1], [-50, 10, 1]], heightAt: (_x: number, _z: number) => 0 } as MapData
  const { tiles } = buildLod(map, 1, [4, 2])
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

it('roots both palm meshes in the visible triangles and reuses the grid at each quality', () => {
  let samples = 0
  const map = {
    worldWidth: 40, worldDepth: 40,
    trees: [[-12, -12, 1], [12, 12, 1]],
    heightAt: (x: number, z: number) => {
      samples++
      return 10 - (x * x + z * z) / 40 + x * z / 80
    },
  } as MapData
  for (const n of [1, 2]) {
    const terrain = new THREE.Mesh(buildTerrainGeometry(map, n, n))
    const before = samples
    const { tiles } = buildLod(map, 1, [n, n])
    expect(samples).toBe(before)
    for (const tile of tiles) {
      const { x, z } = tile.trees[0]
      const ray = new THREE.Raycaster(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0))
      const ground = ray.intersectObject(terrain)[0].point.y
      for (const mesh of [tile.near, tile.far]) {
        retarget(tile, new THREE.Vector3(x, mesh === tile.near ? 0 : 1000, z))
        expect(mesh.count).toBe(1)
        const matrix = new THREE.Matrix4()
        mesh.getMatrixAt(0, matrix)
        expect(matrix.elements[13]).toBeCloseTo(ground - 0.45)
        expect(mesh.geometry.index!.count / 3).toBeLessThanOrEqual(mesh === tile.near ? 48 : 22)
      }
    }
  }
})

it('keeps palm varieties stable when thinning and fits both crowns in one near batch', () => {
  const map = {
    worldWidth: 100, worldDepth: 100, heightAt: (_x: number, _z: number) => 1,
    trees: Array.from({ length: 30 }, (_, i) => [i, 0, 1]),
  } as MapData
  const full = buildLod(map, 1, [4, 4]).tiles[0]
  const low = buildLod(map, 0.45, [2, 2]).tiles[0]
  for (const tree of low.trees) {
    expect(tree.matrix.equals(full.trees[tree.x].matrix)).toBe(true)
    expect(tree.color.equals(full.trees[tree.x].color)).toBe(true)
  }
  expect(new Set(full.trees.map(tree => tree.color.b)).size).toBe(3)
  retarget(full, new THREE.Vector3())
  expect(full.near.count).toBe(map.trees.length)
  const geometry = full.near.geometry
  expect(geometry.index!.count / 3).toBeLessThanOrEqual(43)
  for (const attr of [geometry.attributes.position, geometry.attributes.fanPosition]) {
    for (let i = 0; i < attr.count; i++) {
      const point = new THREE.Vector3().fromBufferAttribute(attr, i)
      expect(geometry.boundingSphere!.containsPoint(point)).toBe(true)
    }
  }
})
