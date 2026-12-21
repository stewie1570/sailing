import { buildTerrain, terrainMeshHeight } from './terrainGrid'
import * as THREE from 'three'
import type { MapData } from '../map/mapData'
import { buildFarTreeGeometry, buildTreeGeometry, nearPalmMaterial } from './treeGeometry'
import { eachVisibleTree, TREE_LOD_FAR, TREE_LOD_NEAR, treeFrame, treeOriginY } from './treeLayout'

const NEAR_SQ = TREE_LOD_NEAR * TREE_LOD_NEAR
const FAR_SQ = TREE_LOD_FAR * TREE_LOD_FAR

type TreeRec = {
  x: number
  y: number
  z: number
  near: boolean
  matrix: THREE.Matrix4
  color: THREE.Color
}

type TreeLod = {
  near: THREE.InstancedMesh
  far: THREE.InstancedMesh
  trees: TreeRec[]
  initialized: boolean
}

export function buildLod(map: MapData, fraction: number, segments: [number, number]) {
  const terrain = buildTerrain(map, ...segments)
  const cells = new Map<string, TreeRec[]>()
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const s = new THREE.Vector3()
  const color = new THREE.Color()
  // Deterministic selection: stride through the list so thinning stays spatially uniform.
  eachVisibleTree(map, fraction, (i, x, z, scale) => {
    const y = treeOriginY(terrainMeshHeight(terrain, x, z))
    q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, (i * 2.399) % (Math.PI * 2)) // golden-angle rotation
    const frame = treeFrame(i, scale)
    s.set(frame.sx, frame.sy, frame.sz)
    m.compose(new THREE.Vector3(x, y, z), q, s)
    const t = ((i * 48271) % 1000) / 1000
    // Tall feather palms, silvery full date palms and compact olive-green sabals.
    if (frame.kind === 0) color.setRGB(0.76 + 0.16 * t, 0.86 + 0.14 * t, 0.78)
    else if (frame.kind === 1) color.setRGB(0.68 + 0.16 * t, 0.83 + 0.14 * t, 1.18)
    else color.setRGB(0.85 + 0.15 * t, 0.76 + 0.15 * t, 0.6)
    // Keep the original instance index for all variation, even across cell boundaries.
    const key = Math.floor(x / 2000) + ',' + Math.floor(z / 2000)
    let trees = cells.get(key)
    if (!trees) {
      trees = []
      cells.set(key, trees)
    }
    trees.push({ x, y, z, near: false, matrix: m.clone(), color: color.clone() })
  })
  const group = new THREE.Group()
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
  const nearMaterial = nearPalmMaterial()
  const nearGeometry = buildTreeGeometry()
  const farGeometry = buildFarTreeGeometry()
  const tiles: TreeLod[] = []
  for (const trees of cells.values()) {
    const near = new THREE.InstancedMesh(nearGeometry, nearMaterial, trees.length)
    const far = new THREE.InstancedMesh(farGeometry, material, trees.length)
    near.count = far.count = 0
    group.add(near, far)
    tiles.push({ near, far, trees, initialized: false })
  }
  return { group, tiles }
}

/** Put each palm on the full mesh or the far mesh. The band between the two distances stops flicker. */
export function retarget(lod: TreeLod, cam: THREE.Vector3) {
  let changed = !lod.initialized
  for (let i = 0; i < lod.trees.length; i++) {
    const tree = lod.trees[i]
    const dx = tree.x - cam.x
    const dy = tree.y - cam.y
    const dz = tree.z - cam.z
    const distSq = dx * dx + dy * dy + dz * dz
    const next = tree.near ? distSq < FAR_SQ : distSq < NEAR_SQ
    if (next !== tree.near) {
      tree.near = next
      changed = true
    }
  }
  if (!changed) return
  lod.initialized = true

  let nearCount = 0
  let farCount = 0
  for (let i = 0; i < lod.trees.length; i++) {
    const tree = lod.trees[i]
    const mesh = tree.near ? lod.near : lod.far
    const slot = tree.near ? nearCount++ : farCount++
    mesh.setMatrixAt(slot, tree.matrix)
    mesh.setColorAt(slot, tree.color)
  }
  lod.near.count = nearCount
  lod.far.count = farCount
  for (const mesh of [lod.near, lod.far]) {
    mesh.visible = mesh.count > 0
    if (!mesh.visible) continue
    // Three caches instance bounds. Refresh them whenever membership changes.
    mesh.computeBoundingSphere()
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  }
}
