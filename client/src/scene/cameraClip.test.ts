import { Line3, Matrix4, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { ferryShape } from './boat/ferryGeometry'
import { hullPenetration } from './boat/collision'
import { MOTOR_PILOT, MOTOR_WHEEL, motorShape } from './boat/motorGeometry'
import { eclipseCameraShape, eclipseShape, tritonShape } from './boat/expeditionGeometry'
import { vesselView } from './boat/vessel'
import type { CameraBox } from './boat/collision'
import { boatShape, buildJib, buildSpin, CARGO_DECK, rigFrame, TRAVELER } from './boat/geometry'
import { createSheets } from './boat/sheets'
import {
  CAMERA_MARGIN,
  CAMERA_NEAR_MAX,
  CAMERA_NEAR_MIN,
  anchoredViewBlocked,
  cameraBlockedByAnchored,
  cameraInsideVessel,
  cameraNear,
  cargoBoxes,
  hullSkinGap,
  motorHelmView,
  resolveChaseCamera,
  type ChaseHull,
} from './cameraClip'

const shape = boatShape()
const hull: ChaseHull = { x: 0, z: 0, yaw: 0, y: 0, shape }
const target = { x: 0, y: 1.15, z: 0 }

function findInside() {
  for (let z = 5; z >= 0; z -= 0.25) {
    const point = { x: 0, y: 1.15, z }
    if (hullSkinGap(hull, point) < 0) return point
  }
  return null
}

it.each([
  { name: 'Supriya', ship: eclipseCameraShape, x: 15 },
  { name: 'ferry', ship: ferryShape(), x: 8 },
])('detects a view through %s even with the lens clear of the ship', ({ ship, x }) => {
  const anchored = { x: 0, y: 0, z: 0, yaw: 0, shape: ship }
  const aim = { x, y: 1.15, z: 0 }
  const camera = { x: -x, y: 1.5, z: -9.7 }
  expect(cameraBlockedByAnchored(anchored, camera)).toBe(false)
  expect(anchoredViewBlocked(anchored, camera, aim)).toBe(true)
  expect(anchoredViewBlocked(anchored, { ...camera, x }, aim)).toBe(false)
})

it('keeps the Triton chase camera clear of the anchored stern during pickup', () => {
  const anchored = { x: 0, y: 0, z: 0, yaw: 0, shape: eclipseCameraShape }
  const sub = { x: 0, y: 0, z: -89, yaw: Math.PI, shape: tritonShape }
  const camera = { x: 0, y: 3.7, z: -79 }
  const resolved = resolveChaseCamera({ camera, target: sub, hull: sub, anchored })
  expect(resolved.z).toBeLessThan(-81.25)
  expect(hullSkinGap(anchored, resolved)).toBeGreaterThanOrEqual(CAMERA_MARGIN)
  expect(hullSkinGap(sub, resolved)).toBeGreaterThanOrEqual(CAMERA_MARGIN)
})

function overYachtDeck(point: { x: number; y: number; z: number }) {
  const deck = eclipseCameraShape.slices.find((slice) => slice.y0 === 5.7)
  if (!deck) return false
  let inside = true
  let edge = Infinity
  for (let i = 0; i < deck.xz.length; i += 2) {
    const j = (i + 2) % deck.xz.length
    const ax = deck.xz[i], az = deck.xz[i + 1], bx = deck.xz[j], bz = deck.xz[j + 1]
    if ((ax - point.x) * (bz - point.z) - (az - point.z) * (bx - point.x) < -1e-6) inside = false
    const abx = bx - ax, abz = bz - az
    const len2 = abx * abx + abz * abz
    const t = len2 > 1e-12 ? Math.min(1, Math.max(0, ((point.x - ax) * abx + (point.z - az) * abz) / len2)) : 0
    edge = Math.min(edge, Math.hypot(ax + abx * t - point.x, az + abz * t - point.z))
  }
  const gap = inside ? -edge : edge
  return gap < CAMERA_MARGIN - 0.03 && point.y < deck.y1 + CAMERA_MARGIN
}

it('keeps the Triton outside camera out of the yacht decks, crane and bridge wings', () => {
  const anchored = { x: 0, y: 0, z: 0, yaw: 0, shape: eclipseCameraShape }
  const sub = { x: 16, y: 0, z: -70, yaw: 0, shape: tritonShape }
  for (const camera of [
    { x: 0, y: 6.6, z: -70 },
    { x: 0, y: 8.6, z: -70 },
    { x: 0, y: 13, z: -67 },
    { x: -5, y: 8.4, z: -77 },
    { x: -2.2, y: 12.4, z: -73 },
    { x: 0, y: 6.5, z: 62 },
    { x: 10.4, y: 17.4, z: 24 },
    { x: 0, y: 12, z: 0 },
  ]) {
    expect(hullSkinGap(anchored, camera), JSON.stringify(camera)).toBeLessThan(CAMERA_MARGIN)
    const resolved = resolveChaseCamera({ camera, target: sub, hull: sub, anchored })
    expect(hullSkinGap(anchored, resolved), JSON.stringify(resolved)).toBeGreaterThanOrEqual(CAMERA_MARGIN - 0.03)
    expect(hullSkinGap(sub, resolved), JSON.stringify(resolved)).toBeGreaterThanOrEqual(CAMERA_MARGIN - 0.03)
    expect(overYachtDeck(resolved), JSON.stringify(resolved)).toBe(false)
  }
})

it('swings a Triton camera around the sub when the yacht blocks the orbit, without closing in', () => {
  const anchored = { x: 0, y: 0, z: 0, yaw: 0, shape: eclipseCameraShape }
  const sub = { x: 0, y: 0, z: -89, yaw: Math.PI, shape: tritonShape }
  const target = { x: 0, y: 0, z: -89 }
  const camera = { x: -1.2, y: 3.8, z: -74 }
  const range = Math.hypot(camera.x - target.x, camera.y - target.y, camera.z - target.z)
  const resolved = resolveChaseCamera({ camera, target, hull: sub, anchored })
  const nudged = resolveChaseCamera({
    camera: { x: -1.0, y: 3.8, z: -74 }, target, hull: sub, anchored,
  })
  expect(hullSkinGap(anchored, resolved), JSON.stringify(resolved)).toBeGreaterThanOrEqual(CAMERA_MARGIN - 0.03)
  expect(hullSkinGap(sub, resolved), JSON.stringify(resolved)).toBeGreaterThanOrEqual(CAMERA_MARGIN - 0.03)
  expect(overYachtDeck(resolved), JSON.stringify(resolved)).toBe(false)
  expect(resolved.y).toBeCloseTo(camera.y)
  expect(Math.hypot(resolved.x - target.x, resolved.y - target.y, resolved.z - target.z)).toBeCloseTo(range, 1)
  // The yacht is no longer between the lens and the sub.
  for (let i = 1; i < 12; i++) {
    const t = i / 12
    const sample = {
      x: resolved.x + (target.x - resolved.x) * t,
      y: resolved.y + (target.y - resolved.y) * t,
      z: resolved.z + (target.z - resolved.z) * t,
    }
    expect(hullSkinGap(anchored, sample), JSON.stringify(sample)).toBeGreaterThanOrEqual(0)
  }
  expect(Math.hypot(nudged.x - resolved.x, nudged.y - resolved.y, nudged.z - resolved.z)).toBeLessThan(2)
})

it('carries a cleared Triton camera with the sub after the yacht blocks the chase view', () => {
  const anchored = { x: 0, y: 0, z: 0, yaw: 0, shape: eclipseCameraShape }
  const sub = { x: 0, y: 0, z: -92, yaw: 0, shape: tritonShape }
  const camera = { x: 0, y: 3.7, z: -81.4 }
  expect(cameraBlockedByAnchored(anchored, camera)).toBe(true)
  const resolved = resolveChaseCamera({ camera, target: sub, hull: sub, anchored })
  expect(cameraBlockedByAnchored(anchored, resolved), JSON.stringify(resolved)).toBe(false)
  const step = 1.5
  // The cleared offset travels with the sub. Clipping the original stern offset
  // again would leave the lens on the yacht while the sub kept closing.
  const carried = resolveChaseCamera({
    camera: { x: resolved.x, y: resolved.y, z: resolved.z + step },
    target: { x: sub.x, y: sub.y, z: sub.z + step },
    hull: { ...sub, z: sub.z + step },
    anchored,
  })
  expect(Math.hypot(carried.x - resolved.x, carried.z - resolved.z)).toBeGreaterThan(step * 0.6)
  expect(cameraBlockedByAnchored(anchored, carried), JSON.stringify(carried)).toBe(false)
  expect(Math.hypot(carried.x - sub.x, carried.z - (sub.z + step))).toBeGreaterThan(4)
})

it('leaves the cockpit camera with Triton while the hull is still clear of the yacht', () => {
  const anchored = { x: 0, y: 0, z: 0, yaw: 0, shape: eclipseCameraShape }
  // The stern stops the sub near z = -80.5. A little farther out the hull is
  // still clear, but the cockpit eye already sits inside the yacht camera margin.
  const sub = { x: 0, y: 0, z: -82, yaw: 0, shape: tritonShape }
  const camera = { x: 0, y: 0.12, z: -81.58 }
  expect(hullPenetration(tritonShape, sub.x, sub.z, sub.yaw, 0, 0, 0, 0, 0, Infinity, eclipseShape)).toBe(0)
  expect(cameraBlockedByAnchored(anchored, camera)).toBe(true)
  const clipped = resolveChaseCamera({
    camera, target: { x: 0, y: 0.12, z: -81.2 }, hull: sub, anchored, allowInsideHull: true,
  })
  expect(Math.hypot(clipped.x - camera.x, clipped.z - camera.z)).toBeGreaterThan(0.2)
  const resolved = resolveChaseCamera({
    camera, target: { x: 0, y: 0.12, z: -81.2 }, hull: sub, anchored,
    allowInsideHull: true, insideVessel: true,
  })
  expect(resolved.x).toBeCloseTo(camera.x)
  expect(resolved.y).toBeCloseTo(camera.y)
  expect(resolved.z).toBeCloseTo(camera.z)
})

it('slides a Triton chase camera off the yacht deck instead of parking above the planks', () => {
  const anchored = { x: 0, y: 0, z: 0, yaw: 0, shape: eclipseCameraShape }
  const sub = { x: 0, y: 0, z: -94, yaw: Math.PI, shape: tritonShape }
  for (const camera of [
    { x: 0, y: 8.6, z: -70 },
    { x: 0, y: 10.7, z: -70 },
    { x: 4, y: 7.2, z: -72 },
    { x: 0, y: 13.05, z: -67 },
  ]) {
    const resolved = resolveChaseCamera({
      camera, target: { x: 0, y: 0, z: -94 }, hull: sub, anchored,
    })
    expect(overYachtDeck(resolved), JSON.stringify(resolved)).toBe(false)
    expect(hullSkinGap(anchored, resolved), JSON.stringify(resolved)).toBeGreaterThanOrEqual(CAMERA_MARGIN - 0.03)
    expect(hullSkinGap(sub, resolved), JSON.stringify(resolved)).toBeGreaterThanOrEqual(CAMERA_MARGIN - 0.03)
  }
})

describe('motorboat helm zoom', () => {
  const view = vesselView('motor')
  const slope = (view.height - view.look) / view.back
  const back = view.minDistance / Math.hypot(1, slope)
  const close = { x: 0, y: view.look + back * slope, z: -back }

  it('reaches eye height over the seat and rises with the wheel', () => {
    const helm = motorHelmView(close, MOTOR_WHEEL.y)!
    const camera = { x: helm.x, y: helm.eye, z: close.z }
    const result = resolveChaseCamera({
      camera, target: { x: helm.x, y: helm.look, z: 0 },
      hull: { ...hull, shape: motorShape() }, allowInsideHull: true,
    })
    expect(result.z).toBeGreaterThan(-1.4)
    expect(result.z).toBeLessThan(-1)
    expect(result.x).toBeCloseTo(MOTOR_WHEEL.x)
    expect(result.y).toBeGreaterThan(1.95)
    expect(result.y).toBeLessThan(2.2)
    const lifted = motorHelmView(close, MOTOR_WHEEL.y + 0.1)!
    expect(lifted.eye - helm.eye).toBeCloseTo(0.1)
    expect(lifted.look - helm.look).toBeCloseTo(0.1)
  })

  it.each([0, -0.25, -0.4])('clears the pilot throughout a helm zoom at lateral slope %f', lateral => {
    const motor = { ...hull, shape: motorShape(), pilotDeck: new Matrix4() }
    let previous: Vector3 | undefined
    for (let i = 0; i <= 100; i++) {
      const z = -3.2 + (3.2 - back) * i / 100
      const local = { x: -z * lateral, y: view.look - z * slope, z }
      const helm = motorHelmView(local, MOTOR_WHEEL.y)
      const camera = helm ? { x: local.x + helm.x, y: helm.eye, z } : local
      const result = resolveChaseCamera({
        camera, target: helm ? { x: helm.x, y: helm.look, z: 0 } : target,
        hull: motor, allowInsideHull: !!helm,
      })
      const eye = new Vector3().copy(result)
      const delta = eye.clone().sub(MOTOR_PILOT)
      expect(Math.hypot(delta.x, delta.z) >= 0.64 || delta.y >= 1.8 + CAMERA_MARGIN - 1e-6).toBe(true)
      if (!lateral && Math.abs(delta.z) < 0.05) {
        expect(eye.x).toBeGreaterThan(camera.x)
        expect(eye.y).toBeCloseTo(camera.y)
      }
      if (previous) expect(eye.distanceTo(previous)).toBeLessThan(0.25)
      if (i === 100 && !lateral) expect(eye.distanceTo(camera)).toBeLessThan(1e-6)
      previous = eye
    }
  })

  it('follows the pitching deck and releases the camera when the pilot leaves', () => {
    const deck = new Matrix4().makeRotationY(1.3).multiply(new Matrix4().makeRotationX(0.12))
    deck.setPosition(100, 0.3, 200)
    const camera = MOTOR_PILOT.clone().add(new Vector3(0.1, 1.5, 0)).applyMatrix4(deck)
    const motor = { ...hull, x: 100, y: 0.3, z: 200, yaw: 1.3, shape: motorShape() }
    const query = { camera, target, allowInsideHull: true }
    const aboard = resolveChaseCamera({ ...query, hull: { ...motor, pilotDeck: deck } })
    const local = new Vector3().copy(aboard).applyMatrix4(deck.clone().invert()).sub(MOTOR_PILOT)
    expect(local.y).toBeCloseTo(1.8 + CAMERA_MARGIN)
    const delivered = resolveChaseCamera({ ...query, hull: motor })
    expect(camera.distanceTo(delivered)).toBeLessThan(1e-6)
  })

  it('keeps the ordinary guard for distant, side, bow and overhead views', () => {
    for (const point of [
      { ...close, z: -3 }, { ...close, x: back, z: 0 },
      { ...close, z: back }, { ...close, y: 2.4 },
    ]) expect(motorHelmView(point, MOTOR_WHEEL.y)).toBeNull()
  })

  it('closes the near plane before the seat and the T-top', () => {
    const helm = motorHelmView(close, MOTOR_WHEEL.y)!
    const camera = { x: helm.x, y: helm.eye, z: close.z }
    const target = { x: helm.x, y: helm.look, z: 0 }
    const motor = { ...hull, shape: motorShape() }
    expect(cameraInsideVessel(false)).toBe(false)
    const guarded = resolveChaseCamera({
      camera, target, hull: motor, allowInsideHull: true,
      insideVessel: cameraInsideVessel(false),
    })
    // Seat back tops out at 1.39 m. The T-top underside is 2.38 m.
    expect(cameraNear(guarded.clearance)).toBeLessThan(guarded.y - 1.39)
    expect(cameraNear(guarded.clearance)).toBeLessThan(2.38 - guarded.y)
    const skipped = resolveChaseCamera({
      camera, target, hull: motor, allowInsideHull: true, insideVessel: true,
    })
    expect(cameraNear(skipped.clearance)).toBeGreaterThan(2.38 - skipped.y)
  })
})

describe('cameraNear', () => {
  it('stays at the far-view plane until the lens is close', () => {
    expect(cameraNear(12)).toBe(CAMERA_NEAR_MAX)
    expect(cameraNear(8)).toBe(CAMERA_NEAR_MAX)
  })

  it('shrinks as a surface approaches, and never clips that surface', () => {
    const near = cameraNear(CAMERA_MARGIN)
    expect(near).toBeGreaterThan(CAMERA_NEAR_MIN)
    expect(near).toBeLessThan(CAMERA_MARGIN)
  })

  it('bottoms out inside a solid', () => {
    expect(cameraNear(0)).toBe(CAMERA_NEAR_MIN)
    expect(cameraNear(Number.NaN)).toBe(CAMERA_NEAR_MAX)
  })
})

describe('resolveChaseCamera', () => {
  it('leaves the ordinary chase view where the sailor put it', () => {
    const camera = { x: 0, y: 5.2, z: -12 }
    const once = resolveChaseCamera({ camera, target, hull })
    const twice = resolveChaseCamera({ camera: once, target, hull })
    expect(once.x).toBeCloseTo(camera.x, 3)
    expect(once.y).toBeCloseTo(camera.y, 3)
    expect(once.z).toBeCloseTo(camera.z, 3)
    expect(twice.z).toBeCloseTo(once.z, 3)
    expect(cameraNear(once.clearance)).toBe(CAMERA_NEAR_MAX)
  })

  it('stops a lens that has swung into the bow on the outside of the stem', () => {
    const inside = findInside()
    expect(inside).not.toBeNull()
    if (!inside) return
    const once = resolveChaseCamera({ camera: inside, target, hull })
    const twice = resolveChaseCamera({ camera: once, target, hull })
    expect(Math.hypot(once.x, once.z)).toBeGreaterThan(Math.hypot(inside.x, inside.z))
    expect(Math.sign(once.z)).toBe(Math.sign(inside.z))
    expect(hullSkinGap(hull, once)).toBeGreaterThanOrEqual(CAMERA_MARGIN - 0.03)
    expect(twice.x).toBeCloseTo(once.x, 2)
    expect(twice.z).toBeCloseTo(once.z, 2)
  })

  it('follows the bow after the hull has yawed', () => {
    const yawed: ChaseHull = { x: 10, z: 20, yaw: Math.PI / 2, y: 0, shape }
    const camera = { x: 15, y: 1.15, z: 20 }
    const look = { x: 10, y: 1.15, z: 20 }
    expect(hullSkinGap(yawed, camera)).toBeLessThan(0)
    const result = resolveChaseCamera({ camera, target: look, hull: yawed })
    expect(result.x).toBeGreaterThan(camera.x)
    expect(Math.abs(result.z - 20)).toBeLessThan(0.6)
    expect(hullSkinGap(yawed, result)).toBeGreaterThanOrEqual(CAMERA_MARGIN - 0.03)
  })

  it('lets a ferry zoom stay over the deck on the way into the chair', () => {
    const inside = findInside()
    expect(inside).not.toBeNull()
    if (!inside) return
    const stayed = resolveChaseCamera({ camera: inside, target, hull, allowInsideHull: true })
    expect(stayed.x).toBeCloseTo(inside.x, 4)
    expect(stayed.z).toBeCloseTo(inside.z, 4)
  })

  it('slides a lens off the mast instead of running up the spar', () => {
    const mast = shape.spars.find((spar) => spar.y1 > spar.y0 + 8 && Math.abs(spar.x0) < 0.01)
    expect(mast).toBeTruthy()
    if (!mast) return
    const camera = { x: mast.x0, y: (mast.y0 + mast.y1) / 2, z: mast.z0 }
    const result = resolveChaseCamera({ camera, target, hull })
    expect(Math.hypot(result.x - camera.x, result.z - camera.z)).toBeGreaterThan(0.25)
    expect(result.y).toBeCloseTo(camera.y, 1)
  })

  it('nudges a lens that is just outside a parcel out to the shell', () => {
    const box: CameraBox = { x: 0, z: 0, y0: 0, y1: 2, cos: 1, sin: 0, halfX: 1, halfZ: 1 }
    const camera = { x: 1.1, y: 1, z: 0 }
    const result = resolveChaseCamera({
      camera,
      target: { x: 1.1, y: 1, z: 20 },
      boxes: [box],
    })
    expect(result.x).toBeCloseTo(1 + CAMERA_MARGIN, 2)
    expect(result.y).toBeCloseTo(1, 2)
    expect(result.z).toBeCloseTo(0, 2)
  })

  it('pulls a lens out of a parcel toward the boat, and stays there', () => {
    const box: CameraBox = { x: 0, z: 0, y0: 0, y1: 2, cos: 1, sin: 0, halfX: 0.6, halfZ: 0.6 }
    const camera = { x: 0, y: 1, z: 0.4 }
    const look = { x: 0, y: 1, z: 12 }
    const once = resolveChaseCamera({ camera, target: look, boxes: [box] })
    const twice = resolveChaseCamera({ camera: once, target: look, boxes: [box] })
    expect(once.z).toBeGreaterThan(0.6)
    expect(once.z).toBeLessThan(0.6 + CAMERA_MARGIN + 0.08)
    expect(twice.z).toBeCloseTo(once.z, 2)
  })

  it('lifts the lens off a bank and ignores the lakebed', () => {
    const bank = resolveChaseCamera({
      camera: { x: 0, y: 1, z: 0 },
      target: { x: 0, y: 1, z: 8 },
      groundAt: () => 3,
    })
    expect(bank.y).toBeCloseTo(3 + CAMERA_MARGIN, 3)
    const lake = resolveChaseCamera({
      camera: { x: 0, y: 2, z: 0 },
      target: { x: 0, y: 2, z: 8 },
      groundAt: () => -6,
    })
    expect(lake.y).toBeCloseTo(2, 3)
  })
})

describe('mainsheet zoom', () => {
  const z = TRAVELER.z
  const trim = { hoist: 1, sheet: 1, jibHoist: 0, spinHoist: 0, jibPort: 0, jibStarboard: 0 }

  it('snaps across the centered tackle on the zoom ray in either direction without changing the aim', () => {
    const sheets = createSheets(rigFrame())
    sheets.update(0, buildJib(), buildSpin(), trim)
    const boat = { ...hull, mainsheet: sheets.cameraPath(new Matrix4()) }
    // Just off the centerline, so the ray can clear both the boom and the deck.
    const eye = (dz: number) => ({ x: 0.044 * (z + dz), y: target.y - 0.305 * (z + dz), z: z + dz })
    for (const side of [-1, 1]) {
      for (const dz of [-0.35, -0.17, -0.1, 0.1, 0.17, 0.35]) {
        const camera = eye(side * dz)
        const result = resolveChaseCamera({ camera, target, hull: boat })
        expect(camera).toEqual(eye(side * dz))
        expect(result.x).toBeCloseTo(result.z * 0.044)
        expect(result.y).toBeCloseTo(target.y - result.z * 0.305)
        expect(Math.sign(result.z - z)).toBe(Math.sign(side * dz))
        expect(Math.abs(result.z - z)).toBeGreaterThan(0.14)
        if (Math.abs(dz) > 0.3) expect(result.z).toBeCloseTo(camera.z)
        else expect(cameraNear(result.clearance)).toBeLessThan(0.13)
      }
    }
    sheets.dispose()
  })

  it('follows the sagging lines on either tack when the deck pitches and heels', () => {
    const sheets = createSheets(rigFrame())
    const jib = buildJib(), spin = buildSpin()
    const deck = new Matrix4().makeRotationY(0.8)
      .multiply(new Matrix4().makeRotationX(0.05))
      .multiply(new Matrix4().makeRotationZ(0.16))
      .setPosition(30, 0.15, -10)
    const look = new Vector3(0, target.y, 0).applyMatrix4(deck)
    for (const boom of [0.65, -0.65]) {
      sheets.update(boom, jib, spin, trim)
      const boat = { ...hull, x: 30, y: 0.15, z: -10, yaw: 0.8, mainsheet: sheets.cameraPath(deck) }
      // Aim the lens at a real cylinder on each part of the sheet.
      for (const i of [18, 21]) {
        const matrix = new Matrix4()
        sheets.mesh.getMatrixAt(i, matrix)
        const end = (y: number) => new Vector3(0, y, 0).applyMatrix4(matrix).applyMatrix4(deck)
        const line = new Line3(end(-0.5), end(0.5))
        const camera = line.getCenter(new Vector3())
        const result = resolveChaseCamera({ camera, target: look, hull: boat })
        const lens = new Vector3(result.x, result.y, result.z)
        const nearest = line.closestPointToPoint(lens, true, new Vector3())
        expect(nearest.distanceTo(lens)).toBeGreaterThan(0.2)
        expect(cameraNear(result.clearance)).toBeLessThan(nearest.distanceTo(lens) - 0.02)
      }
    }
    sheets.dispose()
  })

  it('passes under the boom unless the parcel blocks the closer side', () => {
    const sheets = createSheets(rigFrame())
    sheets.update(0, buildJib(), buildSpin(), trim)
    const boat = { ...hull, mainsheet: sheets.cameraPath(new Matrix4()) }
    const boxes = cargoBoxes({ kind: 'sail', cargo: 'deck', dock: null, pose: boat })
    const camera = { x: 0, y: target.y - 0.31 * (z + 0.11), z: z + 0.11 }
    const forward = resolveChaseCamera({ camera, target, hull: boat })
    expect(forward.z).toBeGreaterThan(z + 0.28)
    expect(hullSkinGap(hull, forward)).toBeGreaterThanOrEqual(CAMERA_MARGIN)
    const result = resolveChaseCamera({ camera, target, hull: boat, boxes })
    expect(result.z).toBeLessThan(z - 0.28)
    expect(boxes[0].z - boxes[0].halfZ - result.z).toBeGreaterThanOrEqual(CAMERA_MARGIN)
    expect(hullSkinGap(hull, result)).toBeGreaterThanOrEqual(CAMERA_MARGIN)
    sheets.dispose()
  })
})

describe('cargoBoxes', () => {
  it('puts the dock parcel on the pontoon', () => {
    const boxes = cargoBoxes({
      kind: 'sail',
      cargo: 'dock',
      dock: { x: 10, y: 1, z: 20, rotationY: 0 },
      pose: null,
    })
    expect(boxes).toHaveLength(1)
    expect(boxes[0].x).toBeCloseTo(10, 4)
    expect(boxes[0].z).toBeCloseTo(20, 4)
    expect(boxes[0].y0).toBeCloseTo(1.02, 4)
    expect(boxes[0].y1 - boxes[0].y0).toBeCloseTo(0.96, 4)
  })

  it('turns the aft-deck crate with the sloop', () => {
    const boxes = cargoBoxes({
      kind: 'sail',
      cargo: 'deck',
      dock: null,
      pose: { x: 100, z: 200, yaw: Math.PI / 2, y: 1 },
    })
    expect(boxes).toHaveLength(1)
    expect(boxes[0].x).toBeCloseTo(100 + CARGO_DECK.z, 3)
    expect(boxes[0].z).toBeCloseTo(200, 3)
    expect(boxes[0].y0).toBeCloseTo(1 + CARGO_DECK.y + 0.04, 3)
  })

  it('lines three cars up for a ferry and leaves an idle run empty', () => {
    const dock = cargoBoxes({
      kind: 'ferry',
      cargo: 'dock',
      dock: { x: 0, y: 0, z: 0, rotationY: 0 },
      pose: null,
    })
    expect(dock).toHaveLength(3)
    const xs = dock.map((box) => box.x).sort((a, b) => a - b)
    expect(xs[1]).toBeCloseTo(0, 3)
    expect(xs[0]).toBeLessThan(-2)
    expect(xs[2]).toBeGreaterThan(2)
    expect(cargoBoxes({ kind: 'sail', cargo: 'none', dock: null, pose: null })).toHaveLength(0)
  })
})
