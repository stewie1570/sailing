import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { CROWN, TRUNK } from './treeLayout'

/** How far the crown leans, in local metres. The boat hits the lower trunk, which stays put. */
const LEAN = 0.55
const STEM_TOP = CROWN.y - 0.85
const FRONDS = 14
const TRUNK_SIDES = 5

const BARK_BASE = [0.42, 0.28, 0.14]
const BARK_TOP = [0.62, 0.44, 0.24]
const FROND_BASE = [0.15, 0.36, 0.1]
const FROND_MID = [0.28, 0.58, 0.15]
const FROND_TIP = [0.41, 0.59, 0.16]

/** Two crown shapes share the same indices and trunk. Only nearby palms need both. */
export function buildTreeGeometry(): THREE.BufferGeometry {
  const trunk = leaningTrunk(TRUNK_SIDES)
  const cap = trunkCap()
  const date = mergeGeometries([trunk, cap, fronds(false)], false)!
  const sabal = mergeGeometries([trunk, cap, fronds(true)], false)!
  date.setAttribute('fanPosition', sabal.attributes.position)
  date.setAttribute('fanNormal', sabal.attributes.normal)
  date.computeBoundingSphere()
  sabal.computeBoundingSphere()
  date.boundingSphere!.union(sabal.boundingSphere!)
  return date
}

export function nearPalmMaterial() {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
  // Sabals have the warmest tint. Reuse its blue channel to avoid another instance buffer.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `
      attribute vec3 fanPosition;
      attribute vec3 fanNormal;
    ` + shader.vertexShader
      .replace('#include <beginnormal_vertex>', `
        float fan = 1.0 - step(0.7, instanceColor.b);
        vec3 objectNormal = mix(normal, fanNormal, fan);
      `)
      .replace('#include <begin_vertex>', 'vec3 transformed = mix(position, fanPosition, fan);')
  }
  return material
}

/**
 * The palm drawn past a few hundred metres. Same height and spread as the full
 * one, with a plainer trunk and six straight fronds, so the outline stays put
 * when the detail drops.
 */
export function buildFarTreeGeometry(): THREE.BufferGeometry {
  const FAR_SIDES = 5
  const FAR_FRONDS = 6
  const trunk = leaningTrunk(FAR_SIDES)
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  for (let i = 0; i < FAR_FRONDS; i++) {
    const angle = (i / FAR_FRONDS) * Math.PI * 2 + 0.4
    const dirX = Math.cos(angle)
    const dirZ = Math.sin(angle)
    const sideX = -dirZ
    const sideZ = dirX
    const tipHalf = 0.3
    const room = Math.sqrt(Math.max(0, CROWN.radius * CROWN.radius - tipHalf * tipHalf)) - LEAN
    const reach = room * (0.9 + (i % 3) * 0.05)
    const yTip = CROWN.y0 + (i % 3) * 1.55
    const along = [0.06, reach]
    const y = [STEM_TOP, yTip]
    const half = [0.55, tipHalf]
    const tint = [FROND_BASE, FROND_TIP]
    const v = positions.length / 3
    for (let s = 0; s < 2; s++) {
      const cx = LEAN + dirX * along[s]
      const cz = dirZ * along[s]
      positions.push(cx + sideX * half[s], y[s], cz + sideZ * half[s])
      positions.push(cx - sideX * half[s], y[s], cz - sideZ * half[s])
      colors.push(...tint[s], ...tint[s])
    }
    indices.push(v, v + 3, v + 1, v, v + 2, v + 3)
  }
  const leaves = new THREE.BufferGeometry()
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  leaves.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  leaves.setIndex(indices)
  leaves.computeVertexNormals()
  const merged = mergeGeometries([trunk, leaves], false)!
  merged.computeBoundingSphere()
  return merged
}

function leaningTrunk(sides: number) {
  const trunk = new THREE.CylinderGeometry(TRUNK.radiusTop, TRUNK.radiusBottom, STEM_TOP, sides, 1, true)
  trunk.translate(0, STEM_TOP / 2, 0)
  const pos = trunk.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const t = Math.min(1, Math.max(0, pos.getY(i) / STEM_TOP))
    pos.setX(i, pos.getX(i) + LEAN * t * t)
  }
  trunk.deleteAttribute('uv')
  trunk.computeVertexNormals()
  paintGradient(trunk, BARK_BASE, BARK_TOP)
  return trunk
}

function paintGradient(geo: THREE.BufferGeometry, bottom: number[], top: number[]) {
  const pos = geo.attributes.position
  const colors = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    const t = Math.min(1, Math.max(0, pos.getY(i) / STEM_TOP))
    colors[i * 3] = bottom[0] + (top[0] - bottom[0]) * t
    colors[i * 3 + 1] = bottom[1] + (top[1] - bottom[1]) * t
    colors[i * 3 + 2] = bottom[2] + (top[2] - bottom[2]) * t
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
}

/** Disc on the leaned crown so the hollow trunk does not show from above. */
function trunkCap(): THREE.BufferGeometry {
  const positions = [LEAN, STEM_TOP, 0]
  const normals = [0, 1, 0]
  const color = [...BARK_TOP]
  for (let i = 0; i < TRUNK_SIDES; i++) {
    const a = (i / TRUNK_SIDES) * Math.PI * 2
    positions.push(LEAN + Math.sin(a) * TRUNK.radiusTop, STEM_TOP, Math.cos(a) * TRUNK.radiusTop)
    normals.push(0, 1, 0)
    color.push(...BARK_TOP)
  }
  const indices: number[] = []
  for (let i = 0; i < TRUNK_SIDES; i++) indices.push(0, i + 1, ((i + 1) % TRUNK_SIDES) + 1)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  geo.setIndex(indices)
  return geo
}

/** Fold each leaf across its widest point, farther out on the broad sabal fans. */
function fronds(fan: boolean): THREE.BufferGeometry {
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  for (let i = 0; i < FRONDS; i++) {
    // Golden-angle spacing puts the short, upright new growth between older leaves.
    const angle = i * 2.399 + 0.2
    const dirX = Math.cos(angle)
    const dirZ = Math.sin(angle)
    const age = i / (FRONDS - 1)
    const reach = (CROWN.radius - LEAN) * (0.62 + 0.38 * age)
    const arch = CROWN.y1 - age * (fan ? 3.25 : 2.1)
    const tip = CROWN.y1 - age * (CROWN.y1 - CROWN.y0)
    const width = fan ? 1.15 + age * 0.3 : 0.72 + age * 0.24
    const mid = reach * (fan ? 0.82 : 0.52)
    const v = positions.length / 3
    positions.push(LEAN, STEM_TOP - 0.2, 0)
    for (const side of [1, -1]) {
      positions.push(LEAN + dirX * mid - dirZ * side * width, arch, dirZ * mid + dirX * side * width)
    }
    positions.push(LEAN + dirX * reach, tip, dirZ * reach)
    colors.push(...FROND_BASE, ...FROND_MID, ...FROND_MID, ...FROND_TIP)
    indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}
