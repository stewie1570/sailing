import { Raycaster, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { buildMainsail, buildSailboat, buildWheel, rigFrame, spinFrame } from './geometry'
import { RUDDER_LOCK } from './dynamics'
import { MOTOR_Z } from './motorDynamics'
import { buildMotorboat, buildOutboard, MOTOR_WHEEL } from './motorGeometry'
import { hullShape } from './shapes'

it('covers the deck up to the hull on both sides', () => {
  const boat = buildSailboat()
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
  // Look down from below the lifelines just inside the hull, aft, amidships and forward.
  for (const [x, z] of [[1.8, -5], [2, -1.5], [0.82, 5]]) {
    for (const side of [-1, 1]) {
      ray.ray.origin.set(side * x, 1.7, z)
      const [hit] = ray.intersectObject(boat)
      expect(hit, `Missing deck at x=${side * x}, z=${z}`).toBeDefined()
      expect(hit.face?.normal.y).toBeGreaterThan(0.9)
    }
  }
  boat.geometry.dispose()
  if (!Array.isArray(boat.material)) boat.material.dispose()
})

it('closes the motorboat bow above the foredeck as seen from the helm', () => {
  const boat = buildMotorboat()
  const ray = new Raycaster(new Vector3(), new Vector3(0, 0, 1))
  for (const x of [-0.01, 0, 0.01]) {
    ray.ray.origin.set(x, 0.79, 3.5)
    expect(ray.intersectObject(boat).length).toBeGreaterThan(0)
  }
  boat.geometry.dispose()
  boat.material.dispose()
})

it('shows the near side of the steering shaft and the uprights at the rail joints', () => {
  const boat = buildMotorboat()
  const { x, y, z } = MOTOR_WHEEL
  const ray = new Raycaster(new Vector3(x, y + 0.12, z + 0.08), new Vector3(0, -1, 0))
  expect(ray.intersectObject(boat)[0]?.point.y).toBeGreaterThan(y + 0.03)
  for (const side of [-1, 1]) {
    ray.set(new Vector3(side * 0.55, 1.47, -0.7), new Vector3(0, 0, 1))
    expect(ray.intersectObject(boat)[0]?.point.z).toBeLessThan(-0.45)
  }
  boat.geometry.dispose()
  boat.material.dispose()
})

it('covers the spoke roots with the hub and connects each spoke to the rim', () => {
  const wheel = buildWheel()
  const ray = new Raycaster(new Vector3(0, 0, -1), new Vector3(0, 0, 1))
  expect(ray.intersectObject(wheel)[0]?.point.z).toBeLessThan(-0.016)
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 2 + i * 2 * Math.PI / 3
    ray.ray.origin.set(Math.cos(a) * 0.275, Math.sin(a) * 0.275, -1)
    expect(ray.intersectObject(wheel).length).toBeGreaterThan(0)
  }
  wheel.geometry.dispose()
  if (!Array.isArray(wheel.material)) wheel.material.dispose()
})

it('leaves the windshield open between its trim rails and side posts', () => {
  const boat = buildMotorboat()
  const ray = new Raycaster(new Vector3(), new Vector3(0, 0, 1), 0, 0.3)
  function hits(x: number, y: number) {
    ray.ray.origin.set(x, y, 0.35)
    return ray.intersectObject(boat).length
  }
  for (const x of [-0.35, 0, 0.35]) {
    expect(hits(x, 1.76)).toBe(0)
    expect(hits(x, 1.98)).toBeGreaterThan(0)
    expect(hits(x, 1.54)).toBeGreaterThan(0)
  }
  for (const x of [-0.45, 0.45]) expect(hits(x, 1.76)).toBeGreaterThan(0)
  boat.geometry.dispose()
  boat.material.dispose()
})

it('fits the motorboat deck to its hull and keeps the outboard inside the collision radius at either lock', () => {
  const boat = buildMotorboat()
  const engine = buildOutboard()
  const shape = hullShape('motor')
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
  for (const [x, z] of [[0.92, -2.5], [1, 0], [0.68, 2.6]]) {
    for (const side of [-1, 1]) {
      ray.ray.origin.set(side * x, 1, z)
      expect(ray.intersectObject(boat)[0]?.face?.normal.y).toBeGreaterThan(0.9)
    }
  }
  expect(shape.radius).toBeLessThan(hullShape('sail').radius)
  engine.position.z = MOTOR_Z
  for (const angle of [-RUDDER_LOCK, 0, RUDDER_LOCK]) {
    engine.rotation.y = angle
    engine.updateMatrixWorld()
    const points = engine.geometry.getAttribute('position')
    const point = new Vector3()
    for (let i = 0; i < points.count; i++) {
      point.fromBufferAttribute(points, i).applyMatrix4(engine.matrixWorld)
      expect(Math.hypot(point.x, point.z)).toBeLessThanOrEqual(shape.radius)
      expect(point.y).toBeGreaterThanOrEqual(shape.skinMinY - 1e-6)
    }
  }
  for (const mesh of [boat, engine]) {
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
})

it('sets the boom at the spinnaker pole and shortens the main by the rise', () => {
  const rig = rigFrame()
  const pole = spinFrame()
  expect(rig.boomY).toBeCloseTo(pole.mast.y)
  const sail = buildMainsail()
  sail.geometry.computeBoundingBox()
  const box = sail.geometry.boundingBox
  expect(box).toBeTruthy()
  if (!box) return
  expect(box.min.y).toBeCloseTo(0)
  // The head stays at the same mast station after the foot rises with the boom.
  expect(rig.boomY + box.max.y).toBeCloseTo(pole.head.y - 0.6)
  sail.geometry.dispose()
  if (!Array.isArray(sail.material)) sail.material.dispose()
})
