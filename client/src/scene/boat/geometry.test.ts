import { Matrix4, Ray, Raycaster, Triangle, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { buildCrate, buildMainsail, buildSailboat, buildSpin, buildWheel, poseMainsail, poseSpin, rigFrame, spinFrame } from './geometry'
import { SHEET_MAX, spinTrim } from './sail'
import { OUTBOARD_LOCK } from './motorDynamics'
import { MOTOR_Z } from './motorDynamics'
import { buildMotorboat, buildOutboard, MOTOR_WHEEL } from './motorGeometry'
import { hullShape } from './shapes'

it('keeps the teak crate within the original cargo footprint with its base on deck', () => {
  const crate = buildCrate()
  expect(crate.geometry.index!.count / 3).toBeLessThan(150)
  crate.geometry.computeBoundingBox()
  const bounds = crate.geometry.boundingBox!
  expect(bounds.min.y).toBeCloseTo(0)
  expect(bounds.max.y).toBeCloseTo(0.96)
  expect(bounds.getSize(new Vector3()).x).toBeCloseTo(1.25)
  expect(bounds.getSize(new Vector3()).z).toBeCloseTo(1.15)
  crate.geometry.dispose()
  crate.material.dispose()
})

it('keeps all four crate walls closed across the plank seams and below the lid', () => {
  const crate = buildCrate()
  const ray = new Raycaster()
  for (const side of [-1, 1]) {
    for (const y of [0.2, 0.249, 0.403, 0.557, 0.711, 0.855]) {
      ray.set(new Vector3(side, y, 0), new Vector3(-side, 0, 0))
      expect(ray.intersectObject(crate).length).toBeGreaterThan(0)
      ray.set(new Vector3(0, y, side), new Vector3(0, 0, -side))
      expect(ray.intersectObject(crate).length).toBeGreaterThan(0)
    }
  }
  crate.geometry.dispose()
  crate.material.dispose()
})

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
  for (const angle of [-OUTBOARD_LOCK, 0, OUTBOARD_LOCK]) {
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

it('keeps the mainsail attachments and panel widths fixed as the leech slats', () => {
  const main = buildMainsail()
  const pos = main.geometry.attributes.position
  const flat = pos.clone()
  let min = 0
  let max = 0
  let stretch = 0
  let pinned = 0
  const identity = new Matrix4()
  for (let frame = 0; frame < 120; frame++) {
    poseMainsail(main, 0, 1, 1, 0, 12, 1 / 60)
    main.updateMatrix()
    expect(main.matrix.equals(identity)).toBe(true)
    for (let i = 0; i < pos.count; i++) {
      const first = i === 0 || flat.getY(i) !== flat.getY(i - 1)
      if (first || flat.getY(i) === 0 || flat.getY(i) === flat.getY(pos.count - 1)) {
        const drift = Math.hypot(pos.getX(i), pos.getY(i) - flat.getY(i), pos.getZ(i) - flat.getZ(i))
        pinned = Math.max(pinned, drift)
      }
      if (first) continue
      const width = Math.hypot(pos.getX(i) - pos.getX(i - 1), pos.getZ(i) - pos.getZ(i - 1))
      stretch = Math.max(stretch, Math.abs(width - (flat.getZ(i - 1) - flat.getZ(i))))
      if (i === pos.count - 1 || pos.getY(i) !== pos.getY(i + 1)) {
        min = Math.min(min, pos.getX(i))
        max = Math.max(max, pos.getX(i))
      }
    }
  }
  expect(pinned).toBe(0)
  expect(stretch).toBeLessThan(1e-5)
  expect(min).toBeLessThan(-0.2)
  expect(max).toBeGreaterThan(0.2)
  main.geometry.dispose()
  if (!Array.isArray(main.material)) main.material.dispose()
})

it('fills to leeward through a tack, settles in calm air and rolls into the boom', () => {
  const main = buildMainsail()
  const pos = main.geometry.attributes.position
  const middle = (pos.count - 1) / 2
  poseMainsail(main, 0, 1, 0, 1, 9, 1 / 60)
  const full = pos.getX(middle)
  expect(full).toBeLessThan(0)
  poseMainsail(main, 0, 1, 0, -1, 9, 1 / 60)
  expect(pos.getX(middle)).toBeLessThan(0)
  for (let i = 0; i < 60; i++) poseMainsail(main, 0, 1, 0, -1, 9, 1 / 60)
  expect(pos.getX(middle)).toBeCloseTo(-full)
  poseMainsail(main, 0, 0.5, 0, -1, 9, 1 / 60)
  expect(main.scale.y).toBe(0.5)
  expect(pos.getX(middle)).toBeCloseTo(-full / 2)
  for (let i = 0; i < 60; i++) poseMainsail(main, 0, 1, 1, 0, 0, 1 / 60)
  for (let i = 0; i < pos.count; i++) expect(pos.getX(i)).toBeCloseTo(0, 6)
  poseMainsail(main, 0, 0, 0, 0, 9, 1 / 60)
  expect(main.visible).toBe(false)
  main.geometry.dispose()
  if (!Array.isArray(main.material)) main.material.dispose()
})

it('keeps a fully trimmed spinnaker forward of the eased main', () => {
  const rig = rigFrame()
  const frame = spinFrame()
  const main = buildMainsail()
  const spin = buildSpin()
  const ray = new Ray()
  const hit = new Vector3()
  function pierces(boom: number, center: number, half: number) {
    poseMainsail(main, boom, 1, 0, Math.sign(boom) * Math.PI, 9, 1)
    poseSpin(spin, frame, center, half, 1, 0, 0)
    const deck = new Matrix4().makeRotationY(boom).setPosition(rig.boomX, rig.boomY, rig.boomZ)
    const pos = main.geometry.attributes.position
    const index = main.geometry.index
    if (!index) return 0
    const tris: Triangle[] = []
    for (let i = 0; i < index.count; i += 3) {
      tris.push(new Triangle(
        new Vector3().fromBufferAttribute(pos, index.getX(i)).applyMatrix4(deck),
        new Vector3().fromBufferAttribute(pos, index.getX(i + 1)).applyMatrix4(deck),
        new Vector3().fromBufferAttribute(pos, index.getX(i + 2)).applyMatrix4(deck),
      ))
    }
    const cloth = spin.geometry.attributes.position
    const clothIndex = spin.geometry.index
    if (!clothIndex) return 0
    let crossings = 0
    for (let i = 0; i < clothIndex.count; i += 3) {
      const ids = [clothIndex.getX(i), clothIndex.getX(i + 1), clothIndex.getX(i + 2)]
      for (let k = 0; k < 3; k++) {
        const a = new Vector3().fromBufferAttribute(cloth, ids[k])
        const b = new Vector3().fromBufferAttribute(cloth, ids[(k + 1) % 3])
        const span = b.clone().sub(a)
        const length = span.length()
        ray.origin.copy(a)
        ray.direction.copy(span).multiplyScalar(1 / length)
        for (const tri of tris) {
          const point = ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)
          if (!point) continue
          const along = point.distanceTo(a)
          if (along > 0.08 && along < length - 0.08 && Math.hypot(point.x, point.z - frame.mast.z) > 1) crossings++
        }
      }
    }
    return crossings
  }
  for (const side of [-1, 1]) {
    const trim = spinTrim(1, 1, side)
    for (const boom of [SHEET_MAX, -SHEET_MAX]) {
      expect(pierces(boom, trim.center, trim.half)).toBe(0)
    }
  }
  main.geometry.dispose()
  spin.geometry.dispose()
  if (!Array.isArray(main.material)) main.material.dispose()
  if (!Array.isArray(spin.material)) spin.material.dispose()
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
