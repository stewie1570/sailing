import type { ShipMessage } from '../../net/protocol'
import { blocked, hullPenetration, type ColliderWorld } from './collision'
import type { diveOrders, SubState } from './expeditionDynamics'
import { diveHeight, rotateYaw, type Pose } from './physics'
import { resumeBerth } from './ram'
import { hullShape } from './shapes'

export const DROP_DISTANCE = 94
export const PICKUP_RADIUS = 5.5
export const LIFT_SECONDS = 8
export const HOLD_SECONDS = 2
export type Phase = 'aboard' | 'launching' | 'away' | 'recovering'

type Location = Pick<Pose, 'x' | 'z' | 'yaw'>

export function aft(ship: Location, distance = DROP_DISTANCE) {
  const offset = rotateYaw(0, -distance, ship.yaw)
  return { x: ship.x + offset.x, z: ship.z + offset.z, yaw: ship.yaw }
}

export function launchClear(world: ColliderWorld, site: Location, fleet: ShipMessage[], time: number) {
  const { x, z, yaw } = site
  const y = diveHeight(x, z, time)
  return !blocked(world, x, z, yaw, y) && !fleet.some(s => !s.carrier && hullPenetration(
    world.shape, x, z, yaw, y, s.x, s.z, s.yaw,
    diveHeight(s.x, s.z, time, s.depth) - s.sink, 0.001, hullShape(s.kind),
  ) > 0)
}

export function newCradle() {
  return {
    phase: 'aboard' as Phase, travel: 0, requested: false, reason: '',
    anchor: null as Location | null,
    armed: false, hold: 0, distance: 0, home: { x: 0, z: 0, yaw: 0 },
  }
}

export type Cradle = ReturnType<typeof newCradle>

// The crew drops anchor when launch is cleared. Lock the horizontal pose
// through both lifts and the dive. Wave heave and roll remain independent.
export function anchorYacht(c: Cradle, ship: Pose) {
  c.anchor ??= { x: ship.x, z: ship.z, yaw: ship.yaw }
  resumeBerth(ship, c.anchor)
}

export function launchReady(yacht: Pose, powered: boolean) {
  return !powered && Math.hypot(yacht.speed, yacht.sway) <= 0.35 && Math.abs(yacht.yawRate) <= 0.01
}

// A ballast command can stay latched even with empty tanks. Check actual vertical motion.
export function recoveryReady(pose: Pose, sub: SubState, orders: ReturnType<typeof diveOrders>) {
  return sub.depth <= 0.1 && Math.abs(sub.down) < 0.1 && Math.hypot(pose.speed, pose.sway) <= 0.25
    && Math.abs(pose.yawRate) <= 0.035 && !orders.ahead && !orders.turn && !orders.up && !orders.slide
    && Math.max(Math.abs(sub.port), Math.abs(sub.starboard), Math.abs(sub.lift), Math.abs(sub.slide)) < 0.01
}

/** travel=0 is secured on deck, travel=1 is free of the cable.
 * A launch inside the circle cannot itself start the recovery timer. */
export function stepCradle(c: Cradle, dt: number, pose: Pose, sub: SubState, stable: boolean) {
  if (c.phase === 'aboard') {
    if (c.requested && !c.reason) c.phase = 'launching'
    c.requested = false
  } else if (c.phase === 'launching') {
    c.travel = Math.min(1, c.travel + dt / LIFT_SECONDS)
    if (c.travel === 1) c.phase = 'away'
  } else if (c.phase === 'away') {
    c.distance = Math.hypot(pose.x - c.home.x, pose.z - c.home.z)
    if (c.distance > PICKUP_RADIUS || sub.depth > 1) c.armed = true
    c.hold = c.armed && c.distance <= PICKUP_RADIUS && stable ? c.hold + dt : 0
    if (c.hold >= HOLD_SECONDS) c.phase = 'recovering'
  } else {
    c.travel = Math.max(0, c.travel - dt / LIFT_SECONDS)
    if (c.travel === 0) Object.assign(c, newCradle())
  }
}
