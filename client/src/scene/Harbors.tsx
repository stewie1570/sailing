import { useMemo } from 'react'
import * as THREE from 'three'
import type { MapData } from '../map/mapData'
import { BEACON_COLUMN, BEACON_LAMP, BEACONS, ROOF_CONE_RADIUS, ROOF_PAD, chartToWorld, type DockBox, type DockPile, pileBase, roofHeight, townBuildings, type DeckSeam, type TownBuilding } from './harborLayout'
import { QUALITY_PRESETS, useQuality } from './quality'
import { buildTerrain } from './terrainGrid'
import { makePlankTexture, plankVertexShader } from './planks'

const ROCK = new THREE.Color(0.62, 0.55, 0.45)
/** Same teak family as the sloop's deck. Fingers are the lighter boards. */
const FINGER_WOOD = new THREE.Color(0.62, 0.48, 0.32)
const DECK_WOOD = new THREE.Color(0.54, 0.4, 0.26)
const PILE_WOOD = new THREE.Color(0.4, 0.29, 0.18)
const STONE = [new THREE.Color(0.46, 0.44, 0.4), new THREE.Color(0.4, 0.38, 0.35), new THREE.Color(0.52, 0.48, 0.43)]
const WALLS = [new THREE.Color(0.91, 0.89, 0.83), new THREE.Color(0.84, 0.79, 0.69), new THREE.Color(0.76, 0.73, 0.64), new THREE.Color(0.62, 0.75, 0.78), new THREE.Color(0.86, 0.63, 0.49), new THREE.Color(0.65, 0.76, 0.62)]
const ROOFS = [new THREE.Color(0.26, 0.28, 0.31), new THREE.Color(0.2, 0.22, 0.25), new THREE.Color(0.38, 0.25, 0.18), new THREE.Color(0.44, 0.22, 0.15)]
const WINDOW = new THREE.Color(0.13, 0.16, 0.2)
const DOORS = [new THREE.Color(0.34, 0.21, 0.13), new THREE.Color(0.08, 0.23, 0.24), new THREE.Color(0.32, 0.1, 0.06)]
const CHIMNEY = new THREE.Color(0.34, 0.27, 0.24)
/** Shade fill for the cottages only. The west fronts look away from the sun. */
const HOUSE_SHADE = new THREE.Color(0.15, 0.14, 0.12)

/** Gable eaves match the old hip: cone radius × √2 × pad, on a mesh that spans ±0.5. */
const ROOF_SPAN = ROOF_CONE_RADIUS * Math.SQRT2 * ROOF_PAD

interface Placement { position: THREE.Vector3; rotationY: number; scale: THREE.Vector3; color: THREE.Color }

function woodTone(base: THREE.Color, x: number, z: number, amount: number) {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  const t = n - Math.floor(n)
  return base.clone().multiplyScalar(1 - amount + t * amount * 2)
}

function instanced(geometry: THREE.BufferGeometry, placements: Placement[], seam: DeckSeam = 0, shade: THREE.Color | null = null, map: THREE.Texture | null = null): THREE.InstancedMesh | null {
  if (placements.length === 0) return null
  // Crossing docks lose the depth test to the piece they meet. The bias is a
  // raster state on one extra instanced draw, so the join does not shimmer.
  const material = new THREE.MeshLambertMaterial({
    polygonOffset: seam > 0,
    polygonOffsetFactor: seam,
    polygonOffsetUnits: seam * 2,
  })
  // Set after construction. Passing map: undefined warns and still allocates.
  // The tile is a brightness mask. The shader scales it to the instance's metres.
  if (map) {
    material.map = map
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = plankVertexShader(shader.vertexShader)
    }
  }
  // Set after construction. Passing emissive: undefined warns and still allocates a color.
  if (shade) material.emissive.copy(shade)
  const mesh = new THREE.InstancedMesh(geometry, material, placements.length)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  placements.forEach((p, i) => {
    q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, p.rotationY)
    m.compose(p.position, q, p.scale)
    mesh.setMatrixAt(i, m)
    mesh.setColorAt(i, p.color)
  })
  mesh.frustumCulled = false
  if (seam > 0) mesh.renderOrder = -seam
  return mesh
}

/** Hip replacement: ridge along local X, slopes toward ±Z, flat face normals. */
function gableGeometry() {
  const p: [number, number, number][] = [
    [-0.5, 0, -0.5],
    [0.5, 0, -0.5],
    [0.5, 0, 0.5],
    [-0.5, 0, 0.5],
    [-0.5, 1, 0],
    [0.5, 1, 0],
  ]
  const faces = [
    [2, 4, 3], [2, 5, 4],
    [0, 5, 1], [0, 4, 5],
    [0, 3, 4],
    [1, 5, 2],
    [0, 1, 2], [0, 2, 3],
  ]
  const positions: number[] = []
  for (const face of faces) {
    for (const i of face) positions.push(...p[i])
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  return geometry
}

/** Unit box sits on y = 0, so a placement's y is the bottom of the piece. */
function pushBox(list: Placement[], building: Pick<TownBuilding, 'x' | 'z' | 'rotationY'>, lx: number, y: number, lz: number, sx: number, sy: number, sz: number, color: THREE.Color) {
  const c = Math.cos(building.rotationY)
  const s = Math.sin(building.rotationY)
  list.push({
    position: new THREE.Vector3(building.x + lx * c + lz * s, y, building.z - lx * s + lz * c),
    rotationY: building.rotationY,
    scale: new THREE.Vector3(sx, sy, sz),
    color,
  })
}

/**
 * Harbours taken from the painted chart: an enclosed mole, finger pontoons,
 * and the shore town beside the basin. Crossing docks are a second instance
 * of the same box, biased in the depth buffer, so the join does not shimmer.
 * Walkways and fingers are planked. Moles stay rock. Piles are one more
 * instanced cylinder, with no texture sample of their own.
 */
export function Harbors({ map, docks, posts }: { map: MapData; docks: DockBox[]; posts: DockPile[] }) {
  const quality = useQuality()
  const meshes = useMemo(() => {
    const terrain = buildTerrain(map, ...QUALITY_PRESETS[quality].terrainSegments)
    const boxes: Placement[][] = [[], []]
    const wood: Placement[][] = [[], []]
    const piles: Placement[] = []
    const homes: Placement[] = []
    const roofs: Placement[] = []
    const beacons: Placement[] = []

    const unitBox = new THREE.BoxGeometry(1, 1, 1)
    unitBox.translate(0, 0.5, 0)
    const roofGeo = gableGeometry()
    const beaconGeo = new THREE.CylinderGeometry(BEACON_COLUMN.radiusTop, BEACON_COLUMN.radiusBottom, 1, 10, 1)
    beaconGeo.translate(0, 0.5, 0)
    // One six-sided cylinder from the lakebed to each post cap.
    const pileGeo = new THREE.CylinderGeometry(0.94, 1, 1, 6, 1, false)
    pileGeo.translate(0, 0.5, 0)
    const planks = makePlankTexture()

    for (const box of docks) {
      if (box.kind === 'mole') {
        boxes[box.seam].push({
          position: new THREE.Vector3(box.x, box.y, box.z),
          rotationY: box.rotationY,
          scale: new THREE.Vector3(box.length, box.height, box.thickness),
          color: ROCK,
        })
        continue
      }
      if (box.yachtPier === 'berth') {
        // Tall rubber fenders and yellow edge markings share the existing box batch.
        const top = box.y + box.height
        const edge = box.thickness / 2
        for (const side of [-1, 1]) {
          pushBox(boxes[0], box, 0, top + 0.005, side * (edge - 0.22),
            box.length, 0.035, 0.33, new THREE.Color(0.99, 0.62, 0.04))
          for (let i = -6; i <= 6; i++) {
            pushBox(boxes[0], box, i * 16, box.y - 0.12, side * edge,
              2.8, box.height, 0.36, new THREE.Color(0.038, 0.05, 0.06))
          }
        }
      }
      wood[box.seam].push({
        position: new THREE.Vector3(box.x, box.y, box.z),
        rotationY: box.rotationY,
        scale: new THREE.Vector3(box.length, box.height, box.thickness),
        color: woodTone(box.kind === 'finger' ? FINGER_WOOD : DECK_WOOD, box.x, box.z, 0.06),
      })
    }
    for (const pile of posts) {
      const base = pileBase(pile, terrain)
      piles.push({
        position: new THREE.Vector3(pile.x, base, pile.z),
        rotationY: pile.rotationY,
        scale: new THREE.Vector3(pile.radius, pile.y + pile.height - base, pile.radius),
        color: woodTone(PILE_WOOD, pile.x, pile.z, 0.14),
      })
    }

    for (const [bx, by] of BEACONS) {
      beacons.push({
        position: chartToWorld(map, bx, by, BEACON_COLUMN.baseY),
        rotationY: 0,
        scale: new THREE.Vector3(BEACON_COLUMN.xz, BEACON_COLUMN.height, BEACON_COLUMN.xz),
        color: new THREE.Color(0.95, 0.95, 0.92),
      })
      beacons.push({
        position: chartToWorld(map, bx, by, BEACON_LAMP.baseY),
        rotationY: 0,
        scale: new THREE.Vector3(BEACON_LAMP.xz, BEACON_LAMP.height, BEACON_LAMP.xz),
        color: new THREE.Color(0.8, 0.08, 0.05),
      })
    }

    for (const b of townBuildings(map)) {
      // Use separate cycles so adjacent cottages mix roof pitches, finishes and entries.
      const style = Math.imul(b.k + 1, 0x9e3779b1) >>> 16
      const roofH = roofHeight(b.shed, b.k)
      const door = DOORS[(style >> 2) % DOORS.length]
      const entrySide = style & 16 ? 1 : -1
      const stoneTop = b.ground + b.stone
      const eave = stoneTop + b.h
      const stone = STONE[b.k % STONE.length]
      // A few cottages are bare stone. The rest are whitewash over the plinth.
      const wall = b.k % 5 === 4 ? STONE[(b.k + 1) % STONE.length].clone().lerp(new THREE.Color(0.8, 0.78, 0.72), 0.65) : WALLS[(style >> 5) % WALLS.length]
      // The plinth steps out past the storey, so the two boxes never share a face.
      homes.push({
        position: new THREE.Vector3(b.x, b.ground, b.z),
        rotationY: b.rotationY,
        scale: new THREE.Vector3(b.w + 0.4, b.stone, b.d + 0.4),
        color: stone,
      })
      homes.push({
        position: new THREE.Vector3(b.x, stoneTop - 0.02, b.z),
        rotationY: b.rotationY,
        scale: new THREE.Vector3(b.w, b.h + 0.02, b.d),
        color: wall,
      })
      roofs.push({
        position: new THREE.Vector3(b.x, eave, b.z),
        rotationY: b.rotationY,
        scale: new THREE.Vector3(b.w * ROOF_SPAN, roofH, b.d * ROOF_SPAN),
        color: ROOFS[(style >> 8) % ROOFS.length],
      })

      const face = b.d / 2 + 0.02
      const stoneFace = (b.d + 0.4) / 2 + 0.02
      // The stone is the ground floor on a hill: the door meets the downhill ground.
      // Openings stay on the unlit mesh so a shaded wall does not wash them out.
      if (b.stone > 2.15) {
        const doorH = Math.min(2.15, b.stone - 0.35)
        pushBox(boxes[0], b, entrySide * b.w * 0.26, b.ground + 0.12, stoneFace, 1.25, doorH, 0.12, door)
        if (b.stone > 2.5) {
          pushBox(boxes[0], b, -entrySide * b.w * 0.2, b.ground + 0.55, stoneFace, Math.min(1.45, b.w * 0.14), Math.min(1.15, b.stone - 1.1), 0.1, WINDOW)
        }
      } else {
        pushBox(boxes[0], b, entrySide * b.w * 0.28, stoneTop, face, 1.15, Math.min(2.15, b.h - 0.55), 0.12, door)
      }
      const windows = b.shed ? 3 : 2
      const span = b.w * (style & 32 ? 0.66 : 0.56)
      const winW = Math.min(2.4, (span / windows) * 0.62)
      const winH = Math.min(1.35, b.h * 0.4)
      const winY = eave - 0.5 - winH
      for (let i = 0; i < windows; i++) {
        const lx = b.stone <= 2.15 && !b.shed
          ? -entrySide * (i * span / 2)
          : -span / 2 + (span / windows) * (i + 0.5)
        pushBox(boxes[0], b, lx, winY, face, winW, winH, 0.1, WINDOW)
      }
      if (b.k % 6 !== 0) {
        const side = b.k % 2 === 0 ? 1 : -1
        pushBox(homes, b, side * b.w * 0.22, eave + roofH - 0.45, 0, 1.15, 1.6, 1.15, CHIMNEY)
      }
    }

    // The surface knows the lakebed depth, but not how far down a pile we see.
    // Fade the submerged section into the lakebed before the water draws over it.
    const pileMesh = instanced(pileGeo, piles)
    if (pileMesh && !Array.isArray(pileMesh.material)) {
      pileMesh.material.transparent = true
      pileMesh.material.onBeforeCompile = (shader) => {
        shader.uniforms.uWaterLevel = { value: map.waterLevel }
        shader.fragmentShader = 'uniform float uWaterLevel;\n' + shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `// Project the fragment-to-camera vector onto world up in view space.
          float eyeHeight = cameraPosition.y - uWaterLevel;
          float depth = dot(vViewPosition, viewMatrix[1].xyz) - eyeHeight;
          diffuseColor.a *= 1.0 - smoothstep(0.0, 1.0, eyeHeight) * smoothstep(0.5, 6.0, depth);
          #include <opaque_fragment>`,
        )
      }
    }

    return [
      instanced(unitBox, wood[0], 0, null, planks),
      instanced(unitBox, wood[1], 1, null, planks),
      pileMesh,
      instanced(unitBox, boxes[0]),
      instanced(unitBox, boxes[1], 1),
      instanced(unitBox, homes, 0, HOUSE_SHADE),
      instanced(roofGeo, roofs),
      instanced(beaconGeo, beacons),
    ].filter((m): m is THREE.InstancedMesh => m !== null)
  }, [map, docks, posts, quality])

  return <>{meshes.map((m, i) => <primitive key={i} object={m} />)}</>
}
