import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { chaseBody } from './cameraClip'
import { terrainMeshHeight, type Terrain } from './terrainGrid'

// Reuse a single draw around the eye. Each cell owns the same plants
// whenever it comes back into range, even if approached from another side.
const CELL = 6
const RADIUS = 8
const CLUMPS = 5
const COUNT = (RADIUS * 2 + 1) ** 2 * CLUMPS

function seaweedPatch(terrain: Terrain, cx: number, cz: number, mesh: THREE.InstancedMesh) {
  const transform = new THREE.Object3D()
  const color = new THREE.Color()
  let count = 0
  for (let i = cx - RADIUS; i <= cx + RADIUS; i++) {
    for (let j = cz - RADIUS; j <= cz + RADIUS; j++) {
      if ((i - cx) ** 2 + (j - cz) ** 2 > RADIUS ** 2) continue
      let seed = Math.imul(i, 73856093) ^ Math.imul(j, 19349663)
      const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
      if (rand() < 0.35) continue
      const x = (i + rand()) * CELL, z = (j + rand()) * CELL
      const height = 0.45 + rand() * 1.12
      for (let k = 0; k < CLUMPS; k++) {
        const px = x + rand() * 2.3, pz = z + rand() * 2.3
        const y = terrainMeshHeight(terrain, px, pz)
        if (y > -2 || Math.abs(px) > terrain.worldWidth / 2 || Math.abs(pz) > terrain.worldDepth / 2) continue
        transform.position.set(px, y - 0.06, pz)
        transform.rotation.y = rand() * Math.PI * 2
        transform.scale.setScalar(height * (0.5 + rand() * 0.65))
        transform.updateMatrix()
        mesh.setMatrixAt(count, transform.matrix)
        mesh.setColorAt(count++, color.setHSL(0.21 + rand() * 0.13, 0.63, 0.12 + rand() * 0.12))
      }
    }
  }
  mesh.count = count
  mesh.instanceMatrix.needsUpdate = true
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
}

function fronds() {
  const vertices = [], indices = [], colors = []
  for (let blade = 0; blade < 7; blade++) {
    const angle = blade * 2.4, dx = Math.cos(angle), dz = Math.sin(angle)
    for (let i = 0; i <= 5; i++) {
      const t = i / 5
      const spread = 0.035 + t * t * blade * 0.075
      const x = dx * spread + Math.sin(6 * t + blade) * t * 0.09
      const y = t * (1 - blade * 0.068), z = dz * spread
      const w = 0.048 * (1 - t ** 3)
      const v = vertices.length / 3
      vertices.push(x - dz * w, y, z + dx * w, x + dz * w, y, z - dx * w)
      for (let side = 0; side < 2; side++) colors.push(0.15 + t, 0.26 + t, 0.22 + t * 0.58)
      if (i) indices.push(v - 2, v - 1, v, v, v - 1, v + 1)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

export function Seaweed() {
  const plants = useRef<THREE.InstancedMesh>(null)
  const geometry = useMemo(() => fronds(), [])
  const last = useRef<{ terrain: Terrain; x: number; z: number }>(undefined)
  useFrame(({ camera }) => {
    const mesh = plants.current
    if (!mesh) return
    const terrain = chaseBody()?.world.terrain
    mesh.visible = camera.position.y < 0 && !!terrain
    if (!mesh.visible || !terrain) return
    const x = Math.floor(camera.position.x / CELL), z = Math.floor(camera.position.z / CELL)
    if (last.current?.terrain === terrain && last.current.x === x && last.current.z === z) return
    seaweedPatch(terrain, x, z, mesh)
    last.current = { terrain, x, z }
  })
  return <instancedMesh ref={plants} args={[geometry, undefined, COUNT]} frustumCulled={false}>
    <meshLambertMaterial vertexColors side={THREE.DoubleSide} />
  </instancedMesh>
}
