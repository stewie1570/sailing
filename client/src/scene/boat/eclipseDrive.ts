import { DoubleSide, Matrix4, Vector3 } from 'three'
import { eclipse } from './expeditionDynamics'
import { addBox, addCylinderBetween as tube, type Geo, quad, type RGB, toMesh, vert } from './meshParts'

const bronze: RGB = [0.91, 0.51, 0.16]
const steel: RGB = [0.43, 0.52, 0.56]
const blue: RGB = [0.1, 0.19, 0.25]
const shaftY = -3.88

// The foil is a single swept, pitched sheet. Local +Z is the shaft axis.
function propeller(g: Geo, radius: number, hand: number) {
  tube(g, 0, 0, -0.24, 0, 0, 0.3, radius * 0.22, bronze, { sides: 8, capped: true })
  tube(g, 0, 0, -0.32, 0, 0, -0.23, radius * 0.14, steel, { capped: true })
  for (let i = 0; i < 5; i++) {
    const a = i * 2 * Math.PI / 5
    const c = Math.cos(a), s = Math.sin(a)
    let left = 0, right = 0
    for (const [r, sweep, width, pitch] of [
      [0.16, 0, 0.09, 0.07], [0.56, 0, 0.24, 0.12],
      [0.89, 0.13, 0.22, 0.075], [0.97, 0.19, 0.05, 0.018],
    ]) {
      const edge = (side: number) => {
        const offset = hand * (sweep + side * width)
        return vert(g, (c * r - s * offset) * radius, (s * r + c * offset) * radius,
          side * pitch * radius, bronze)
      }
      const l = edge(-1), h = edge(1)
      if (left) quad(g, left, l, h, right)
      left = l
      right = h
    }
  }
}

/** One draw for all moving gear. Keep each part's original vertices and rotate
 * just the ranges whose shaft or steering angle changed since the last frame. */
export function buildEclipseDrive() {
  const g: Geo = { pos: [], col: [], idx: [] }
  const matrix = new Matrix4(), spin = new Matrix4(), vertex = new Vector3()
  const h = eclipse
  function part(build: () => void, x: number, y: number, z: number, offset = 0) {
    const start = g.pos.length / 3
    build()
    const end = g.pos.length / 3
    let yaw = NaN, angle = 0
    return (az: number, turn = 0) => {
      if (yaw === az && !turn) return
      yaw = az
      angle = (angle + turn) % (2 * Math.PI)
      matrix.makeRotationY(az).multiply(spin.makeRotationZ(angle))
      matrix.setPosition(x + offset * Math.sin(az), y, z + offset * Math.cos(az))
      for (let i = start; i < end; i++) {
        vertex.fromArray(g.pos, i * 3).applyMatrix4(matrix)
        position.setXYZ(i, vertex.x, vertex.y, vertex.z)
        vertex.fromArray(normals, i * 3).transformDirection(matrix)
        normal.setXYZ(i, vertex.x, vertex.y, vertex.z)
      }
      changed = true
    }
  }

  const mains = [1, -1].map(side => {
    const x = h.screwX * side
    tube(g, x, shaftY, h.screwZ, x, -3, -53, 0.21, steel)
    tube(g, x, shaftY, -64.55, x, -3.76, -63.2, 0.38, blue, { capped: true })
    for (const leg of [-1, 1]) tube(g, x, -3.8, -64, x + leg, -1.35, -63, 0.16, steel)
    tube(g, x, -3, h.rudderZ, x, -1.3, h.rudderZ, 0.29, steel)
    return {
      screw: part(() => propeller(g, 1.84, side), x, shaftY, h.screwZ),
      rudder: part(() => {
        addBox(g, 0, 0, -0.66, 0.36, 3.5, 2.85, blue)
        tube(g, 0, -1.75, 0.75, 0, 1.75, 0.75, 0.18, steel)
      }, x, -3.92, h.rudderZ),
    }
  })
  const pod = part(() => {
    addBox(g, 0, 1.35, 0, 0.58, 2.6, 1.4, blue)
    tube(g, 0, 0, -1.35, 0, 0, 1.55, 0.62, steel, { sides: 10, capped: true })
    tube(g, 0, 0, 1.54, 0, 0, 1.88, 0.41, blue, { capped: true })
    tube(g, 0, 2.04, 0, 0, 2.65, 0, 0.95, steel, { sides: 10 })
  }, 0, -4, h.podZ)
  const podScrew = part(() => propeller(g, 1.52, 1), 0, -4, h.podZ, -1.6)
  const bow = h.bowZ.map(z => {
    tube(g, 0.42, -4.9, z, 0.42, -2, z, 0.12, steel)
    tube(g, 0.2, -3.45, z, 0.7, -3.45, z, 0.3, blue, { capped: true })
    return part(() => propeller(g, 1.29, 1), 0, -3.45, z)
  })
  const mesh = toMesh(g, 'Eclipse propulsion')
  mesh.material.side = DoubleSide
  const { position, normal } = mesh.geometry.attributes
  const normals = normal.array.slice()
  let changed = false
  function update(dt: number, port: number, starboard: number, rudder: number, az: number, power: number, bowPower: number) {
    changed = false
    mains[0].screw(0, port * dt * 10)
    mains[1].screw(0, -starboard * dt * 10)
    mains[0].rudder(rudder * h.lock)
    mains[1].rudder(rudder * h.lock)
    pod(az)
    podScrew(az, power * dt * 12)
    for (const screw of bow) screw(Math.PI / 2, -bowPower * dt * 15)
    if (changed) {
      position.needsUpdate = true
      normal.needsUpdate = true
    }
  }
  update(0, 0, 0, 0, 0, 0, 0)
  mesh.geometry.computeBoundingSphere()
  mesh.frustumCulled = true
  return { mesh, update }
}
