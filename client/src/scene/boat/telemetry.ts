import type { DockingStatus } from './docking'
import type { Pose } from './physics'

/** Latest hull state, written from the sim frame and read by the chart. */
export const telemetry = {
  ready: false,
  docking: null as DockingStatus,
  get moored() { return this.docking?.state === 'moored' },
  x: 0,
  z: 0,
  yaw: 0,
  speed: 0,
  sway: 0,
  yawRate: 0,
  rudder: 0,
}

/** The chart measures clockwise from north (world −Z). */
export function formatHeading(yaw: number) {
  const degrees = Math.round(180 - yaw * 180 / Math.PI)
  return `${((degrees % 360 + 360) % 360).toString().padStart(3, '0')}°`
}

const MS_TO_KN = 1.943844

/** Knots through the water. Negative when the hull is making way astern. */
export function speedKnots(speed: number, sway: number) {
  const through = Math.hypot(speed, sway)
  if (through < 0.04) return 0
  return (speed < -0.04 ? -through : through) * MS_TO_KN
}

/** Knots through the water, with a leading minus when she is making way astern. */
export function formatKnots(speed: number, sway: number) {
  const surge = Number.isFinite(speed) ? speed : 0
  const drift = Number.isFinite(sway) ? sway : 0
  const kn = speedKnots(surge, drift)
  return `${kn < -0.05 ? '−' : ''}${Math.abs(kn).toFixed(1)} kn`
}

/**
 * Screws count as engine once they are out of stop.
 * A sail counts once enough cloth is out to see it.
 */
const DRIVE_ON = 0.02

/** Screws are out of the stop notch. */
export function enginesRunning(port: number, starboard: number) {
  return [port, starboard].some((value) => Number.isFinite(value) && Math.abs(value) > DRIVE_ON)
}

/** Engine, sail, both, or neither. The chart hover uses this wording. */
export function propulsionLabel(
  port: number,
  starboard: number,
  hoist: number,
  jibHoist: number,
  spinHoist = 0,
) {
  const powered = enginesRunning(port, starboard)
  const sailing = [hoist, jibHoist, spinHoist].some((value) => Number.isFinite(value) && value > DRIVE_ON)
  if (powered && sailing) return 'Engine and sail'
  if (powered) return 'Under engine'
  if (sailing) return 'Under sail'
  return 'Idle'
}

/** Round up so the countdown never says zero while the boat is still free. */
export function formatDocking(docking: DockingStatus): string {
  if (docking?.state === 'near') return 'dockable'
  if (docking?.state !== 'countdown') return ''
  const seconds = Math.ceil(docking.seconds * 10) / 10
  return `dockable ${seconds.toFixed(1)}s`
}

export function publishTelemetry(pose: Pose, docking: DockingStatus = null) {
  telemetry.docking = docking
  telemetry.ready = true
  telemetry.x = pose.x
  telemetry.z = pose.z
  telemetry.yaw = pose.yaw
  telemetry.speed = pose.speed
  telemetry.sway = pose.sway
  telemetry.yawRate = pose.yawRate
}

/** Steering-wheel hub in viewport pixels, so the rudder slider can sit across it. */
export const wheelScreen = {
  x: 0,
  y: 0,
  radius: 80,
  visible: false,
  // A forward view can still need the fallback position if the wheel is off screen.
  facingForward: false,
}

export function publishWheel(x: number, y: number, radius: number, visible: boolean, facingForward = false) {
  wheelScreen.x = x
  wheelScreen.y = y
  wheelScreen.radius = radius
  wheelScreen.visible = visible
  wheelScreen.facingForward = facingForward
}

/**
 * Hub and rim in world metres. The picture is moved after the chase step, so
 * the screen position is projected from the camera that actually draws.
 */
export const wheelWorld = {
  on: false,
  hx: 0,
  hy: 0,
  hz: 0,
  rx: 0,
  ry: 0,
  rz: 0,
}

export function publishWheelWorld(
  hub: { x: number; y: number; z: number } | null,
  rim?: { x: number; y: number; z: number },
) {
  if (!hub || !rim) {
    wheelWorld.on = false
    return
  }
  wheelWorld.on = true
  wheelWorld.hx = hub.x
  wheelWorld.hy = hub.y
  wheelWorld.hz = hub.z
  wheelWorld.rx = rim.x
  wheelWorld.ry = rim.y
  wheelWorld.rz = rim.z
}
