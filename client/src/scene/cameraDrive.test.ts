import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { helmHardware, rigFrame, WHEEL_RADIUS } from './boat/geometry'
import { chaseOffset, rotateYaw } from './boat/physics'
import {
  CAMERA_GAIN_FAR,
  CAMERA_GAIN_MIN,
  CAMERA_GAIN_NEAR,
  DECK_LOOK,
  HELM_LOOK_CLEARANCE,
  applyNudge,
  cameraControlGain,
  chaseAim,
  facingForward,
  helmLookLocal,
  helmMinDistance,
  sailHelmPitch,
  stepChaseCamera,
} from './cameraDrive'
import { tritonCockpit } from './boat/tritonView'
import { vesselView } from './boat/vessel'

describe('steering slider view', () => {
  it('includes both 45° boundaries and ignores elevation and heading wrap', () => {
    for (const yaw of [0, 1.3, Math.PI, -6.2, 5 * Math.PI]) {
      for (const side of [-1, 1]) {
        for (const horizontal of [1, 0.02]) {
          const view = (angle: number) => rotateYaw(0, horizontal, yaw + side * angle * Math.PI / 180)
          for (const angle of [0, 44, 45]) expect(facingForward(view(angle), yaw)).toBe(true)
          for (const angle of [45.01, 90, 180]) expect(facingForward(view(angle), yaw)).toBe(false)
        }
      }
    }
  })
})

it('keeps cabin look on the orbit sphere so the Triton view stays inside', () => {
  const min = vesselView('triton').minDistance
  const target = new THREE.Vector3(0, 0, 0)
  for (const height of [6 / 60, -6 / 60]) {
    const camera = { position: new THREE.Vector3(0, Math.tan(0.2) * min, -min).setLength(min) }
    let seated = true
    for (let i = 0; i < 180; i++) {
      applyNudge(camera, target, { yaw: 0, height, distance: 1 }, min, true)
      const distance = camera.position.distanceTo(target)
      expect(distance).toBeCloseTo(min)
      seated = tritonCockpit(distance, min, seated)
      expect(seated).toBe(true)
    }
    expect(camera.position.y).toBeGreaterThan(target.y)
  }
})

it('lets a controller zoom as close as the motorboat orbit controls', () => {
  const view = vesselView('motor')
  const camera = { position: new THREE.Vector3(0, 2, -2.5) }
  const target = new THREE.Vector3(0, view.look, 0)
  for (let i = 0; i < 12; i++) {
    applyNudge(camera, target, { distance: 0.45, height: 0, yaw: 0 }, view.minDistance)
  }
  expect(camera.position.distanceTo(target)).toBeCloseTo(view.minDistance)
})

describe('cameraControlGain', () => {
  it('leaves the usual chase and farther views at full speed', () => {
    expect(cameraControlGain(CAMERA_GAIN_FAR)).toBe(1)
    expect(cameraControlGain(12.7)).toBe(1)
    expect(cameraControlGain(40)).toBe(1)
  })

  it('drops to the fine-adjust floor when the lens is very close', () => {
    expect(cameraControlGain(CAMERA_GAIN_NEAR)).toBe(CAMERA_GAIN_MIN)
    expect(cameraControlGain(1.4)).toBe(CAMERA_GAIN_MIN)
    expect(cameraControlGain(0)).toBe(CAMERA_GAIN_MIN)
  })

  it('eases between the close floor and the usual chase', () => {
    const mid = cameraControlGain((CAMERA_GAIN_NEAR + CAMERA_GAIN_FAR) / 2)
    expect(mid).toBeGreaterThan(CAMERA_GAIN_MIN)
    expect(mid).toBeLessThan(1)
    expect(cameraControlGain(4.5)).toBeGreaterThan(cameraControlGain(3))
    expect(cameraControlGain(8)).toBeGreaterThan(cameraControlGain(4.5))
  })
})

describe('close camera nudges', () => {
  const yawOf = (camera: THREE.Vector3, target: THREE.Vector3) =>
    Math.atan2(camera.x - target.x, camera.z - target.z)
  const yawDelta = (from: number, to: number) => {
    let delta = to - from
    while (delta > Math.PI) delta -= 2 * Math.PI
    while (delta < -Math.PI) delta += 2 * Math.PI
    return Math.abs(delta)
  }

  it('yaws, lifts, and zooms less when the camera is close to the boat', () => {
    const target = new THREE.Vector3(0, 1.15, 0)
    const far = new THREE.Vector3(0, 3.4, -16)
    const close = new THREE.Vector3(0, 1.5, -1.85)
    expect(far.distanceTo(target)).toBeGreaterThan(CAMERA_GAIN_FAR)
    expect(close.distanceTo(target)).toBeLessThan(CAMERA_GAIN_NEAR)

    const farYawCam = { position: far.clone() }
    const closeYawCam = { position: close.clone() }
    applyNudge(farYawCam, target, { yaw: 0.4, height: 0, distance: 1 }, 1.4)
    applyNudge(closeYawCam, target, { yaw: 0.4, height: 0, distance: 1 }, 1.4)
    const farYaw = yawDelta(yawOf(far, target), yawOf(farYawCam.position, target))
    const closeYaw = yawDelta(yawOf(close, target), yawOf(closeYawCam.position, target))
    expect(farYaw).toBeCloseTo(0.4)
    expect(closeYaw).toBeCloseTo(0.4 * CAMERA_GAIN_MIN)
    expect(closeYaw).toBeLessThan(farYaw)

    const farLiftCam = { position: far.clone() }
    const closeLiftCam = { position: close.clone() }
    applyNudge(farLiftCam, target, { yaw: 0, height: 1.2, distance: 1 }, 1.4)
    applyNudge(closeLiftCam, target, { yaw: 0, height: 1.2, distance: 1 }, 1.4)
    expect(farLiftCam.position.y - far.y).toBeCloseTo(1.2)
    expect(closeLiftCam.position.y - close.y).toBeCloseTo(1.2 * CAMERA_GAIN_MIN)

    const farZoomCam = { position: far.clone() }
    const closeZoomCam = { position: close.clone() }
    applyNudge(farZoomCam, target, { yaw: 0, height: 0, distance: 0.8 }, 1.4)
    applyNudge(closeZoomCam, target, { yaw: 0, height: 0, distance: 0.8 }, 1.4)
    const farZoom = farZoomCam.position.distanceTo(target) / far.distanceTo(target)
    const closeZoom = closeZoomCam.position.distanceTo(target) / close.distanceTo(target)
    expect(farZoom).toBeCloseTo(0.8)
    expect(closeZoom).toBeCloseTo(0.8 ** CAMERA_GAIN_MIN)
    expect(closeZoom).toBeGreaterThan(farZoom)
  })
})

describe('helmLookLocal', () => {
  it('sits just above the wheel rim on the centreline', () => {
    const wheel = { x: 0, y: 1.8, z: -2.18 }
    const rim = 0.33
    const look = helmLookLocal(wheel, rim)
    expect(look.x).toBe(0)
    expect(look.z).toBe(wheel.z)
    expect(look.y).toBeCloseTo(wheel.y + rim + HELM_LOOK_CLEARANCE)
    expect(look.y).toBeGreaterThan(wheel.y + rim)
  })
})

describe('stepChaseCamera', () => {
  it('keeps a desktop chase on the deck centre', () => {
    const camera = { x: 10, y: 5.2, z: -8 }
    const prev = { x: 10, y: 1, z: 4, yaw: 0.4 }
    const pose = { x: 12, z: 7 }
    const y = 1.4
    const yaw = 0.7
    const aim = stepChaseCamera(camera, prev, pose, y, yaw, DECK_LOOK, DECK_LOOK)
    expect(aim).toEqual({ x: pose.x, y: y + DECK_LOOK.y, z: pose.z })
    // Same move the deck chase used before the phone aim: translate, then yaw around the hull.
    const dYaw = yaw - prev.yaw
    const translatedX = 10 + (pose.x - prev.x)
    const translatedZ = -8 + (pose.z - prev.z)
    const off = rotateYaw(translatedX - pose.x, translatedZ - pose.z, dYaw)
    expect(camera.x).toBeCloseTo(pose.x + off.x)
    expect(camera.z).toBeCloseTo(pose.z + off.z)
    expect(camera.y).toBeCloseTo(5.2 + (y - prev.y))
  })

  it('retargets a phone to just above the helm without moving the lens', () => {
    const camera = { x: 0, y: 5.2, z: -12 }
    const prev = { x: 0, y: 0, z: 0, yaw: 0 }
    const look = helmLookLocal({ x: 0, y: 1.8, z: -2.18 }, 0.33)
    const aim = stepChaseCamera(camera, prev, { x: 0, z: 0 }, 0, 0, DECK_LOOK, look)
    expect(aim).toEqual(chaseAim({ x: 0, z: 0 }, 0, 0, look))
    expect(aim.z).toBeCloseTo(-2.18)
    expect(camera).toEqual({ x: 0, y: 5.2, z: -12 })
  })

  it('centres a phone picture just above the wheel', () => {
    const hardware = helmHardware()
    const look = helmLookLocal(hardware.wheel, WHEEL_RADIUS)
    const camera = new THREE.PerspectiveCamera(55, 9 / 16, 1.5, 45000)
    const parked = chaseOffset(0, 12, 5.2)
    camera.position.set(parked.x, parked.y, parked.z)
    camera.lookAt(look.x, look.y, look.z)
    camera.updateMatrixWorld(true)
    const hub = hardware.wheel.clone().project(camera)
    const rim = hardware.wheel.clone()
    rim.y += WHEEL_RADIUS
    rim.project(camera)
    expect(Math.abs(hub.x)).toBeLessThan(0.02)
    expect(rim.y).toBeLessThan(0.02)
    expect(rim.y).toBeGreaterThan(-0.08)
    expect(hub.y).toBeLessThan(rim.y)
  })

  it('holds that helm aim at the centre while the hull yaws', () => {
    const look = helmLookLocal({ x: 0, y: 1.8, z: -2.18 }, 0.33)
    const camera = { x: 0, y: 5.2, z: -12 }
    const yaw = Math.PI / 2
    const aim = stepChaseCamera(camera, { x: 0, y: 0, z: 0, yaw: 0 }, { x: 0, z: 0 }, 0, yaw, look, look)
    const expected = chaseAim({ x: 0, z: 0 }, 0, yaw, look)
    expect(aim.x).toBeCloseTo(expected.x)
    expect(aim.z).toBeCloseTo(expected.z)
    const offset = rotateYaw(0 - look.x, -12 - look.z, yaw)
    expect(camera.x).toBeCloseTo(expected.x + offset.x)
    expect(camera.z).toBeCloseTo(expected.z + offset.z)
  })
})

describe('sailboat helm framing', () => {
  it.each(['desktop', 'phone'])('shows the lower main and deck at the %s zoom limit', (layout) => {
    const view = vesselView('sail')
    const phone = layout === 'phone'
    const look = phone ? helmLookLocal(helmHardware().wheel, WHEEL_RADIUS) : DECK_LOOK
    const pivot = new THREE.Vector3(look.x, look.y, look.z)
    const camera = new THREE.PerspectiveCamera(55, phone ? 9 / 16 : 16 / 9, 0.1, 45000)
    const distance = phone ? helmMinDistance(look) : view.minDistance
    camera.position.set(0, view.height, -view.back).sub(pivot).setLength(distance).add(pivot)
    camera.lookAt(pivot)
    const forward = camera.getWorldDirection(new THREE.Vector3())
    const lift = sailHelmPitch(forward, 0, 0)
    expect(THREE.MathUtils.radToDeg(lift)).toBeCloseTo(15)
    camera.rotateX(lift)
    camera.updateMatrixWorld()
    const rig = rigFrame()
    const sail = new THREE.Vector3(-0.9, rig.boomY + 1, rig.boomZ - 1.5).project(camera)
    const deck = new THREE.Vector3(0.65, view.look, -0.5).project(camera)
    expect(Math.abs(sail.x)).toBeLessThan(1)
    expect(Math.abs(deck.x)).toBeLessThan(1)
    expect(sail.y).toBeGreaterThan(0)
    expect(sail.y).toBeLessThan(1)
    expect(deck.y).toBeLessThan(0)
    expect(deck.y).toBeGreaterThan(-1)
  })

  it('eases out as the camera pulls away or turns to look alongside', () => {
    const yaw = Math.PI / 2
    const bow = rotateYaw(0, 1, yaw)
    const lift = sailHelmPitch(bow, yaw, 0)
    expect(lift).toBeGreaterThan(0)
    expect(sailHelmPitch(bow, yaw, 1.5)).toBeCloseTo(lift / 2)
    expect(sailHelmPitch(bow, yaw, 5)).toBe(0)
    expect(sailHelmPitch(rotateYaw(1, 0, yaw), yaw, 0)).toBe(0)
    expect(sailHelmPitch(rotateYaw(0, -1, yaw), yaw, 0)).toBe(0)
    expect(sailHelmPitch({ x: 0, z: 0 }, yaw, 0)).toBe(0)
  })
})

describe('helmMinDistance', () => {
  it('reaches the aft deck just behind the wheel', () => {
    const view = vesselView('sail')
    const helm = helmLookLocal(helmHardware().wheel, WHEEL_RADIUS)
    const min = helmMinDistance(helm)
    expect(min).toBeGreaterThan(1)
    expect(min).toBeLessThan(view.minDistance)

    const dy = view.height - helm.y
    const dz = -view.back - helm.z
    const len = Math.hypot(dy, dz)
    const z = helm.z + (dz / len) * min
    expect(z).toBeLessThan(helm.z)
    expect(z).toBeGreaterThan(-6)
  })
})
