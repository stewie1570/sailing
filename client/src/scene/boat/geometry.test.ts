import { Raycaster, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { buildSailboat } from './geometry'
import { RUDDER_LOCK } from './dynamics'
import { MOTOR_Z } from './motorDynamics'
import { buildMotorboat, buildOutboard } from './motorGeometry'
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
