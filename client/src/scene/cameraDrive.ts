import { MathUtils, type Vector3, type Matrix4 } from 'three'
import { rotateYaw } from './boat/physics'
import { vesselView } from './boat/vessel'

/** The view is within 45° of the bow if its forward component is at
 * least as large as its sideways component. Ignore the camera's elevation. */
export function facingForward(direction: { x: number; z: number }, yaw: number) {
  const local = rotateYaw(direction.x, direction.z, -yaw)
  return local.z > 0 && local.z + 1e-10 >= Math.abs(local.x)
}

const LOOK_UP = 0.34

/** The outside orbit corresponding to a given look direction from the helm. */
export function cockpitOffset(offset: Vector3, radius: number, yaw: number, pitch: number) {
  return offset.setFromSphericalCoords(radius, Math.PI / 2 - LOOK_UP + pitch, yaw + Math.PI)
}

// Keep OrbitControls on its usual sphere. Use only its angles to look
// around the cabin, with room above the usual chase angle to look up.
export function cockpitDirection(offset: Vector3, yaw: number, cabin: Matrix4) {
  const azimuth = Math.atan2(-offset.x, -offset.z) - yaw
  const elevation = Math.atan2(offset.y, Math.hypot(offset.x, offset.z))
  const pitch = LOOK_UP - elevation
  return offset.set(Math.sin(azimuth) * Math.cos(pitch), Math.sin(pitch),
    Math.cos(azimuth) * Math.cos(pitch)).transformDirection(cabin)
}

/** Lift the picture at the sloop's helm, fading back to the deck for a wider or side view. */
export function sailHelmPitch(direction: { x: number; z: number }, yaw: number, zoomOutMetres: number) {
  // The view direction is a unit vector, so looking down over the deck also reduces the lift.
  const forward = direction.x * Math.sin(yaw) + direction.z * Math.cos(yaw)
  const ahead = MathUtils.smoothstep(forward, 0.5, 0.9)
  const close = 1 - MathUtils.smoothstep(zoomOutMetres, 0, 3)
  return MathUtils.degToRad(15) * ahead * close
}

/**
 * Camera nudges from the controller, consumed once per chase frame.
 * Distance is a scale on the offset from the boat (1 leaves it). Yaw rotates
 * that offset: negative swings the camera toward the port side.
 */
interface Nudge {
  yaw: number
  height: number
  distance: number
}

let nudge: Nudge = { yaw: 0, height: 0, distance: 1 }

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

/**
 * Usual chase sits farther out than this, so drag and look stay at full speed.
 * Closer in, the same motion covers less of the hull and is easier to place.
 */
export const CAMERA_GAIN_FAR = 10

/** Helm-close and nearer. Orbit, zoom, and look sit at {@link CAMERA_GAIN_MIN}. */
export const CAMERA_GAIN_NEAR = 2

/** Floor so a close camera still moves, just slowly enough to fine-tune. */
export const CAMERA_GAIN_MIN = 0.32

/**
 * How much of a camera reposition to apply at this range.
 * 1 from {@link CAMERA_GAIN_FAR} outward. Eases down to {@link CAMERA_GAIN_MIN}
 * at {@link CAMERA_GAIN_NEAR} so a close view can be nudged without jumping.
 */
export function cameraControlGain(distance: number) {
  if (!(distance < CAMERA_GAIN_FAR)) return 1
  if (distance <= CAMERA_GAIN_NEAR) return CAMERA_GAIN_MIN
  const t = (distance - CAMERA_GAIN_NEAR) / (CAMERA_GAIN_FAR - CAMERA_GAIN_NEAR)
  const eased = t * t * (3 - 2 * t)
  return CAMERA_GAIN_MIN + (1 - CAMERA_GAIN_MIN) * eased
}

export function nudgeCamera(part: { yaw?: number; height?: number; distance?: number }) {
  if (part.yaw) nudge.yaw = clamp(nudge.yaw + part.yaw, -1.4, 1.4)
  if (part.height) nudge.height = clamp(nudge.height + part.height, -10, 10)
  if (part.distance && part.distance !== 1) nudge.distance = clamp(nudge.distance * part.distance, 0.45, 2.2)
}

type CameraAction = 'zoomOut' | 'zoomIn' | 'lookStbd' | 'lookPort' | 'lookUp' | 'lookDown'

export function driveCamera(read: (id: CameraAction) => number, dt: number) {
  const zoom = read('zoomOut') - read('zoomIn')
  const look = read('lookStbd') - read('lookPort')
  const lift = read('lookUp') - read('lookDown')
  if (zoom || look || lift) {
    nudgeCamera({ distance: Math.exp(zoom * 0.85 * dt), yaw: look * 1.15 * dt, height: lift * 6 * dt })
  }
}

interface Movable {
  position: { x: number; y: number; z: number; set: (x: number, y: number, z: number) => void }
}

/** Take this frame's nudge. The chase camera and the bridge look both read it once. */
export function consumeCameraNudge(): Nudge {
  const next = nudge
  nudge = { yaw: 0, height: 0, distance: 1 }
  return next
}

/** Match the chase orbit: stay just above the look target, and stop short of straight overhead. */
const LOOK_ELEVATION_MIN = 0.015
const LOOK_ELEVATION_MAX = Math.PI / 2 - 0.02

/** Move the chase camera by a nudge that has already been taken off the queue. */
export function applyNudge(
  camera: Movable,
  target: { x: number; y: number; z: number },
  next: Nudge,
  minDistance = 4.5,
  lookOnSphere = false,
) {
  if (next.yaw === 0 && next.height === 0 && next.distance === 1) return

  const range = Math.hypot(
    camera.position.x - target.x,
    camera.position.y - target.y,
    camera.position.z - target.z,
  ) || 1
  const gain = cameraControlGain(range)
  const yaw = next.yaw * gain
  const height = next.height * gain
  const distance = next.distance === 1 ? 1 : next.distance ** gain

  if (yaw !== 0) {
    const spun = rotateYaw(camera.position.x - target.x, camera.position.z - target.z, yaw)
    camera.position.x = target.x + spun.x
    camera.position.z = target.z + spun.z
  }

  let dx = camera.position.x - target.x
  let dy = camera.position.y - target.y
  let dz = camera.position.z - target.z
  if (distance !== 1) {
    const dist = Math.hypot(dx, dy, dz) || 1
    const scaled = clamp(dist * distance, minDistance, 9000)
    const zoom = scaled / dist
    dx *= zoom
    dy *= zoom
    dz *= zoom
  }
  // Cabin and bridge look uses the orbit angles only. A vertical lift would
  // change the radius and drop the close view back outside the vessel.
  if (lookOnSphere && height !== 0) {
    const radius = Math.hypot(dx, dy, dz) || 1
    const horiz = Math.hypot(dx, dz)
    const heading = Math.atan2(dx, dz)
    const elevation = clamp(
      Math.atan2(dy, horiz) + height / radius,
      LOOK_ELEVATION_MIN,
      LOOK_ELEVATION_MAX,
    )
    const flat = Math.cos(elevation) * radius
    camera.position.set(
      target.x + Math.sin(heading) * flat,
      target.y + Math.sin(elevation) * radius,
      target.z + Math.cos(heading) * flat,
    )
    return
  }
  const y = clamp(target.y + dy + height, target.y + 0.2, target.y + 48)
  camera.position.set(target.x + dx, y, target.z + dz)
}

/** Apply and clear the pending nudge. Orbit controls read the camera afterwards and keep their limits. */
export function applyCameraNudge(
  camera: Movable,
  target: { x: number; y: number; z: number },
  minDistance?: number,
  lookOnSphere = false,
) {
  applyNudge(camera, target, consumeCameraNudge(), minDistance, lookOnSphere)
}

/** Where the chase picture is centred, in ship-local metres. */
export interface ChaseLook {
  x: number
  y: number
  z: number
}

/** Desktop and tablet. Midships, just above the deck. */
export const DECK_LOOK: ChaseLook = { x: 0, y: 1.15, z: 0 }

/** Same cutoff as the phone helm layout. Tablets stay on the deck aim. */
export const PHONE_HELM = '(max-width: 500px), (max-height: 500px) and (max-width: 950px)'

/**
 * Gap above the wheel rim. The phone picture stays centred in that air,
 * so the helm sits just under the middle of the view.
 */
export const HELM_LOOK_CLEARANCE = 0.22

/** Phone chase aim: just above the steering wheel, on the centreline. */
export function helmLookLocal(wheel: { x: number; y: number; z: number }, rim: number): ChaseLook {
  return { x: wheel.x, y: wheel.y + rim + HELM_LOOK_CLEARANCE, z: wheel.z }
}

/**
 * Closest a phone may dolly while the picture stays centred on the helm.
 * The orbit limit is still the deck minimum, 4.5 m from midships. From the
 * wheel that same spot is on the aft deck, just behind the helm.
 */
export function helmMinDistance(helm: ChaseLook) {
  const view = vesselView('sail')
  const dy = view.height - view.look
  const dz = -view.back
  const len = Math.hypot(dy, dz) || 1
  const closeY = view.look + (dy / len) * view.minDistance
  const closeZ = (dz / len) * view.minDistance
  return Math.hypot(closeY - helm.y, closeZ - helm.z)
}

/** World point the chase picture is centred on. */
export function chaseAim(
  pose: { x: number; z: number },
  y: number,
  yaw: number,
  look: ChaseLook,
): { x: number; y: number; z: number } {
  const off = rotateYaw(look.x, look.z, yaw)
  return { x: pose.x + off.x, y: y + look.y, z: pose.z + off.z }
}

interface ChasePoint {
  x: number
  y: number
  z: number
}

/**
 * Carry the chase camera with the hull and aim it.
 * `prevLook` is the aim used last frame, so a switch (deck centre to the
 * helm) retargets without sliding the lens. While the aim stays put, the
 * lens keeps its offset and yaws with `yaw`, the lagged heading.
 */
export function stepChaseCamera(
  camera: ChasePoint,
  prev: { x: number; y: number; z: number; yaw: number },
  pose: { x: number; z: number },
  y: number,
  yaw: number,
  prevLook: ChaseLook,
  look: ChaseLook,
): ChasePoint {
  const dYaw = yaw - prev.yaw
  const motionBefore = rotateYaw(prevLook.x, prevLook.z, prev.yaw)
  const motionAfter = rotateYaw(prevLook.x, prevLook.z, yaw)
  let cx = camera.x + (pose.x - prev.x) + (motionAfter.x - motionBefore.x)
  let cy = camera.y + (y - prev.y)
  let cz = camera.z + (pose.z - prev.z) + (motionAfter.z - motionBefore.z)
  const aim = chaseAim(pose, y, yaw, look)
  if (dYaw !== 0) {
    const off = rotateYaw(cx - aim.x, cz - aim.z, dYaw)
    cx = aim.x + off.x
    cz = aim.z + off.z
  }
  camera.x = cx
  camera.y = cy
  camera.z = cz
  return aim
}
