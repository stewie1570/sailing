import { driftForces, WATERLINE, type DriftConditions } from './drift'
import type { Pose } from './physics'

// SI throughout. Bollard pulls, resistance and positions are game calibration,
// not measured performance. At cruise, useful thrust ≈ shaft power × efficiency / speed.
export const eclipse = {
  mass: 11_600_000, inertia: 2.55e10,
  ...WATERLINE.eclipse, endArea: 320, sideArea: 1840, windArm: 3,
  screwZ: -65, screwX: 6, rudderZ: -70, bowZ: [65, 57], podZ: -65,
  mainN: 6.5e6 * 0.68 / 12, podN: 3.8e6 * 0.68 / 12, tunnelN: 64_000,
  rudderArea: 9, lock: 35 * Math.PI / 180,
  slew: 12 * Math.PI / 180, // ABB CO1400 manoeuvring rate in radians per second
  surgeLinear: 16_000, surgeQuad: 5300, swayLinear: 440_000, swayQuad: 470_000,
  yawLinear: 6e8, yawQuad: 4.8e10,
}
export const triton = {
  mass: 11_000, inertia: 24_000, horizontalX: 1.45, verticalX: 1.1,
  // Effective thrust at 3 kn, limited by the small propellers.
  thrust: 12_500 * 0.28 / 1.54, variable: 250, neutral: 125, maxDepth: 1000,
  stabilityArm: 0.25, pitchInertia: 19_000, rollInertia: 12_000, damping: 24_000,
  surgeLinear: 500, surgeQuad: 1590, swayLinear: 4500, swayQuad: 3300,
  yawLinear: 8500, yawQuad: 11_000, heaveLinear: 2200, heaveQuad: 3200,
}

export function bridgeOrders() {
  // Positive helm and bow command are starboard. Azimuth follows the ferry (+port).
  return { port: 0, starboard: 0, rudder: 0, bow: 0, az: 0, pod: 0 }
}
type Bridge = ReturnType<typeof bridgeOrders>

export function diveOrders() {
  return {
    ahead: 0, turn: 0, up: 0, slide: 0, ballast: 0,
    depthTarget: null as number | null, headingTarget: null as number | null,
  }
}
type Dive = ReturnType<typeof diveOrders>

export function subState() {
  return {
    port: 0, starboard: 0, lift: 0, slide: 0, ballast: triton.neutral,
    depth: 0, down: 0, integral: 0, landed: false,
    pitch: 0, roll: 0, pitchRate: 0, rollRate: 0,
  }
}
export type SubState = ReturnType<typeof subState>

export const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
const clamp = (n: number, max = 1) => Math.min(max, Math.max(-max, n))
const ramp = (value: number, target: number, step: number) => value + clamp(clamp(target) - value, step)
const square = (rpm: number) => rpm * Math.abs(rpm)

type Load = { surge: number; sway: number; yaw: number }

// +x port, +z ahead. Moment about +Y is z Fx − x Fz.
function push(f: Load, x: number, z: number, ahead: number, port: number) {
  f.surge += ahead
  f.sway += port
  f.yaw += z * port - x * ahead
}

function advance(p: Pose, f: Load, hull: typeof eclipse | typeof triton, mass: number, dt: number) {
  const { speed: u, sway: v, yawRate: r } = p
  const drag = hull.surgeLinear + hull.surgeQuad * Math.abs(u)
  const lateral = hull.swayLinear + hull.swayQuad * Math.abs(v)
  const turn = hull.yawLinear + hull.yawQuad * Math.abs(r)
  // As on the outboard, implicit damping and a midpoint heading.
  p.speed = (u + dt * (f.surge / mass + v * r)) / (1 + dt * drag / mass)
  p.sway = (v + dt * (f.sway / mass - u * r)) / (1 + dt * lateral / mass)
  p.yawRate = (r + dt * f.yaw / hull.inertia) / (1 + dt * turn / hull.inertia)
  const mid = p.yaw + p.yawRate * dt / 2
  p.yaw += p.yawRate * dt
  p.x += dt * (p.speed * Math.sin(mid) + p.sway * Math.cos(mid))
  p.z += dt * (p.speed * Math.cos(mid) - p.sway * Math.sin(mid))
}

export function yachtLoad(p: Pose, drive: Bridge) {
  const h = eclipse
  const f = { surge: 0, sway: 0, yaw: 0 }
  for (const side of [-1, 1]) {
    const rpm = side > 0 ? drive.port : drive.starboard
    const x = h.screwX * side
    push(f, x, h.screwZ, h.mainN * square(rpm) * (rpm < 0 ? 0.75 : 1), 0)
    // Axial inflow at each blade includes its own wash. Astern the
    // discharge misses the rudder and the water flow reverses the helm.
    const flow = p.speed - x * p.yawRate + 6 * Math.max(rpm, 0)
    const angle = drive.rudder * h.lock
    const lift = 500 * h.rudderArea * square(flow) * Math.sin(2 * angle)
    push(f, x, h.rudderZ, -lift * Math.sin(angle), lift * Math.cos(angle))
  }
  const tunnel = -h.tunnelN * square(drive.bow) / (1 + (p.speed / 2.2) ** 2)
  for (const z of h.bowZ) push(f, 0, z, 0, tunnel)
  const pod = h.podN * square(drive.pod)
  push(f, 0, h.podZ, pod * Math.cos(drive.az), pod * Math.sin(drive.az))
  return f
}

export function stepEclipse(p: Pose, drive: Bridge, order: Bridge, dt: number, air?: DriftConditions) {
  drive.port = ramp(drive.port, order.port, dt / 5)
  drive.starboard = ramp(drive.starboard, order.starboard, dt / 5)
  drive.rudder = ramp(drive.rudder, order.rudder, dt / 4)
  drive.bow = ramp(drive.bow, order.bow, dt / 1.5)
  drive.pod = ramp(drive.pod, order.pod, dt / 3)
  drive.az = wrap(drive.az + clamp(wrap(order.az - drive.az), eclipse.slew * dt))
  const f = yachtLoad(p, drive)
  if (air) {
    const drift = driftForces(p, air, eclipse, 1)
    f.surge += drift.surge
    f.sway += drift.sway
    f.yaw += drift.yaw
  }
  advance(p, f, eclipse, eclipse.mass, dt)
}

function depthControl(sub: SubState, order: Dive, dt: number) {
  if (order.up !== 0) order.depthTarget = null
  if (order.depthTarget === null) {
    sub.integral = 0
    return order.up
  }
  const error = sub.depth - order.depthTarget
  const request = 0.82 * error + 2.1 * sub.down + sub.integral
  if (Math.abs(request) < 1 || request * error < 0) {
    sub.integral = clamp(sub.integral + 0.14 * error * dt, 0.55)
  }
  return clamp(request)
}

export function stepTriton(p: Pose, sub: SubState, order: Dive, dt: number, limit = triton.maxDepth,
  wave?: { pitch: number; roll: number }) {
  const h = triton
  if (order.turn !== 0) order.headingTarget = null
  const turn = order.headingTarget === null ? order.turn
    : clamp(2.5 * wrap(p.yaw - order.headingTarget) + 2.4 * p.yawRate)
  const mix = Math.max(1, Math.abs(order.ahead) + Math.abs(turn))
  sub.port = ramp(sub.port, (order.ahead + turn) / mix, 2.5 * dt)
  sub.starboard = ramp(sub.starboard, (order.ahead - turn) / mix, 2.5 * dt)
  const reach = Math.max(1, Math.hypot(order.up, order.slide))
  sub.lift = ramp(sub.lift, depthControl(sub, order, dt) / reach, 3 * dt)
  sub.slide = ramp(sub.slide, order.slide / reach, 3 * dt)
  sub.ballast = Math.max(0, Math.min(h.variable, sub.ballast + order.ballast * 25 * dt))
  const mass = h.mass + sub.ballast - h.neutral
  const f = { surge: 0, sway: 0, yaw: 0 }
  push(f, h.horizontalX, 0, h.thrust * sub.port, 0)
  push(f, -h.horizontalX, 0, h.thrust * sub.starboard, 0)
  // The transverse jet acts through the centre of mass. Right is starboard (−X).
  push(f, 0, 0, 0, -h.thrust * sub.slide)
  advance(p, f, h, mass, dt)

  // Depth positive down. Equal vertical jets straddle the CG, with no
  // pitch arm. Weight acts at the origin, buoyancy above it.
  const weight = mass * 9.81
  const buoyancy = h.mass * 9.81
  const portJet = h.thrust * sub.lift
  const starboardJet = h.thrust * sub.lift
  const drag = h.heaveLinear + h.heaveQuad * Math.abs(sub.down)
  sub.down += dt * (weight - buoyancy - portJet - starboardJet - drag * sub.down) / mass
  const bottom = Math.max(0, Math.min(limit, h.maxDepth))
  sub.depth = Math.min(bottom, Math.max(0, sub.depth + dt * sub.down))
  if ((sub.depth === bottom && sub.down > 0) || (sub.depth === 0 && sub.down < 0)) sub.down = 0

  const restore = buoyancy * h.stabilityArm
  const pitchTorque = -restore * Math.sin(sub.pitch) * Math.cos(sub.roll)
  const rollTorque = h.verticalX * (portJet - starboardJet) - restore * Math.sin(sub.roll) * Math.cos(sub.pitch)
  const waveLoad = restore * Math.max(0, 1 - sub.depth / 2)
  sub.pitchRate += dt * (pitchTorque + waveLoad * (wave?.pitch ?? 0) - h.damping * sub.pitchRate) / h.pitchInertia
  sub.rollRate += dt * (rollTorque + waveLoad * (wave?.roll ?? 0) - h.damping * sub.rollRate) / h.rollInertia
  sub.pitch += dt * sub.pitchRate
  sub.roll += dt * sub.rollRate
}
