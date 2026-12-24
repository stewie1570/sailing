import { driftForces, type DriftConditions, WATERLINE } from './drift'
import type { Pose } from './physics'
import { holdStill } from './ram'
import { MOTOR_BEAM, MOTOR_LOA } from './vessel'

/** Full helm swings the outboard nearly athwartships. The sloop rudder stops at 35°. */
export const OUTBOARD_LOCK = (80 * Math.PI) / 180

// Pathfinder 2500 sea trial mass. Inertia estimated from length and beam.
// SI units throughout. See README for calibration and assumptions.
const MASS = 2020
const HULL = {
  mass: MASS,
  // Include the water accelerated sideways by the bow and stern in a turn.
  inertia: 2 * MASS * (MOTOR_LOA ** 2 + MOTOR_BEAM ** 2) / 12,
  endArea: 2.1,
  sideArea: 7.5,
  windArm: 0.38,
  ...WATERLINE.motor,
}
export const MOTOR_Z = -MOTOR_LOA / 2 - 0.22
const WATER_DENSITY = 1000
// Effective thrust at the boat, not engine shaft output.
const STATIC_THRUST = 4200
const USEFUL_POWER = 113000
const LEG_AREA = 0.055
const NORMAL_SLOPE = 1.25

/**
 * Surge forward, sway and yaw positive to port. The lower unit's local
 * velocity includes the stern swinging about CG.
 * Resolve a force normal to the leg, opposing crossflow: ½ρAV² Cn, with
 * Cn ≈ slope × sin(incidence). This form needs no division at zero speed,
 * reverses with sternway and can only remove energy in neutral.
 */
export function outboardForces(pose: Pose, throttle: number, steering: number) {
  const angle = steering * OUTBOARD_LOCK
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
  // At docking speed direct more of the same thrust sideways. Fade the
  // assist out by 1.5 m/s and leave passive flow over the leg unchanged.
  const assist = Math.max(0, 1 - (u / 1.5) ** 2) ** 2
  const side = s * (1 + 0.4 * assist)
  const scale = thrust / Math.hypot(c, side)
  const sway = scale * side + normal * c
  return { surge: scale * c - normal * s, sway, yaw: MOTOR_Z * sway }
}

const STILL_AIR = { wind: { speed: 0, blowYaw: 0 } }

/** Propeller speed and leg position, both normalised to [-1, 1]. */
export function createOutboard() {
  return { rpm: 0, steering: 0 }
}

type Outboard = ReturnType<typeof createOutboard>

function stepOutboard(motor: Outboard, throttle: number, steering: number, dt: number) {
  // Limit hydraulic travel even if the wheel jumps instantly on a touchscreen.
  const travel = 1.15 * dt
  motor.steering += Math.max(-travel, Math.min(travel, steering - motor.steering))
  // Neutral disengages the prop. A new gear builds thrust from zero.
  if (motor.rpm * throttle <= 0) motor.rpm = 0
  const tau = Math.abs(throttle) > Math.abs(motor.rpm) ? 0.35 + 0.45 * Math.abs(throttle) : 0.32
  motor.rpm += (throttle - motor.rpm) * (1 - Math.exp(-dt / tau))
}

/** One planar step, called at the collision integrator's cadence (≤50 ms). */
export function stepMotor(
  pose: Pose, motor: Outboard, throttle: number, steering: number,
  dt: number, air: DriftConditions = STILL_AIR, moored = false,
) {
  stepOutboard(motor, moored ? 0 : throttle, steering, dt)
  if (moored) {
    holdStill(pose)
    return
  }
  const { speed: u, sway: v, yawRate: r } = pose
  const speed = Math.abs(u)
  const force = outboardForces(pose, motor.rpm, motor.steering)
  // Apparent wind already accounts for boat motion. Keep it and the
  // swell active at speed, including air resistance on a calm day.
  const drift = driftForces(pose, air, HULL, 1)
  force.surge += drift.surge
  force.sway += drift.sway
  force.yaw += drift.yaw

  // Resist sideways motion at the bow during a short reverse burst.
  // Ease that resistance around one knot so a sustained turn can develop.
  const bow = MOTOR_LOA / 2
  const reverse = Math.max(0, -motor.rpm) / (1 + (speed / 0.5) ** 4)
  const reaction = -7000 * reverse * (v + bow * r)
  force.sway += reaction
  force.yaw += bow * reaction

  // Displacement drag eases onto the plane ahead. A square transom
  // backing into the water keeps its higher resistance.
  const drag = 55 + speed * (2.4 + 80 / (1 + (Math.max(0, u) / 5) ** 4))
  const lateral = 700 + 1250 * speed + 2250 * Math.abs(v)
  const damping = 3000 + 4600 * speed + 18000 * Math.abs(r)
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
