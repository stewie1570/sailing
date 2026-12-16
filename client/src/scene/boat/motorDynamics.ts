import { driftForces, type DriftConditions } from './drift'
import { RUDDER_LOCK } from './dynamics'
import type { Pose } from './physics'
import { holdStill } from './ram'
import { MOTOR_BEAM, MOTOR_LOA } from './vessel'

// Pathfinder 2500 sea trial mass. Inertia estimated from length and beam.
// SI units throughout. See README for calibration and assumptions.
const MASS = 2020
const HULL = {
  mass: MASS,
  inertia: MASS * (MOTOR_LOA ** 2 + MOTOR_BEAM ** 2) / 12,
  endArea: 2.7,
  sideArea: 6,
  windArm: 0.15,
  waterlineLength: 6.8,
  waterlineBeam: 2.3,
}
export const MOTOR_Z = -MOTOR_LOA / 2 - 0.22
const WATER_DENSITY = 1000
// Effective thrust at the boat, not engine shaft output.
const STATIC_THRUST = 4200
const USEFUL_POWER = 113000
const LEG_AREA = 0.055
const NORMAL_SLOPE = 1.25

/**
 * Surge forward, sway and yaw positive to port. The lower unit turns with
 * the thrust axis. Its local velocity includes the stern swinging about CG.
 * Resolve a force normal to the leg, opposing crossflow: ½ρAV² Cn, with
 * Cn ≈ slope × sin(incidence). This form needs no division at zero speed,
 * reverses with sternway and can only remove energy in neutral.
 */
export function outboardForces(pose: Pose, throttle: number, steering: number) {
  const angle = steering * RUDDER_LOCK
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const u = pose.speed
  const v = pose.sway + MOTOR_Z * pose.yawRate
  const normal = 0.5 * WATER_DENSITY * LEG_AREA * NORMAL_SLOPE * Math.hypot(u, v) * (u * s - v * c)

  // Approximate static thrust, then limit useful propulsive power as
  // advance speed builds. Reverse has less bite behind the transom.
  const advance = Math.max(0, Math.sign(throttle) * (u * c + v * s))
  const thrust = throttle * Math.abs(throttle) * (throttle < 0 ? 0.4 : 1)
    * Math.min(STATIC_THRUST, USEFUL_POWER / Math.max(1, advance))
  const sway = thrust * s + normal * c
  return { surge: thrust * c - normal * s, sway, yaw: MOTOR_Z * sway }
}

/** One planar step, called at the collision integrator's cadence (≤50 ms). */
export function stepMotor(
  pose: Pose, throttle: number, steering: number, dt: number, air?: DriftConditions, moored = false,
) {
  if (moored) {
    holdStill(pose)
    return
  }
  const { speed: u, sway: v, yawRate: r } = pose
  const speed = Math.abs(u)
  const force = outboardForces(pose, throttle, steering)
  if (air) {
    const drift = driftForces(pose, air, HULL, 1 / (1 + (speed / 3) ** 2))
    force.surge += drift.surge
    force.sway += drift.sway
    force.yaw += drift.yaw
  }

  // Displacement drag eases onto the plane ahead. A square transom
  // backing into the water keeps its higher resistance.
  const drag = 85 + speed * (2.5 + 126 / (1 + (Math.max(0, u) / 5) ** 4))
  const lateral = 950 + 1550 * speed + 2400 * Math.abs(v)
  const damping = 3800 + 3300 * speed + 16000 * Math.abs(r)
  // Implicit damping keeps the stiff lateral resistance stable at speed.
  const surge = (u + dt * (force.surge / HULL.mass + v * r)) / (1 + dt * drag / HULL.mass)
  const sway = (v + dt * (force.sway / HULL.mass - u * r)) / (1 + dt * lateral / HULL.mass)
  const yawRate = (r + dt * force.yaw / HULL.inertia) / (1 + dt * damping / HULL.inertia)
  const mid = pose.yaw + yawRate * dt / 2
  pose.speed = surge
  pose.sway = sway
  pose.yawRate = yawRate
  pose.yaw += yawRate * dt
  pose.x += (Math.sin(mid) * surge + Math.cos(mid) * sway) * dt
  pose.z += (Math.cos(mid) * surge - Math.sin(mid) * sway) * dt
}
