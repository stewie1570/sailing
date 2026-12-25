/**
 * Twin-screw, single-rudder dynamics for the 14 m hull, plus the main and the jib.
 *
 * Body frame: +surge toward the bow, +sway toward local +x (port when the bow
 * is along +z), +yaw rate swings the bow to port. Starboard helm is a positive
 * rudder command and, with way on, a negative yaw rate.
 *
 * The rudder only bites when water is moving over it — boat speed plus prop
 * wash. Ahead wash and astern wash are the same strength, so the helm answers
 * about as readily in reverse as it does ahead, and it does nothing at rest
 * with the screws stopped.
 * Unequal screws yaw the boat even then, which is how a twin-screw yacht
 * turns inside a slip. Under bare poles the exposed hull and rig still
 * catch the breeze. Only mooring lines hold the boat still in a slip.
 *
 * The jib sits forward, so its lateral force is a yaw on the sail plan. The
 * hull only takes up a little of that yaw. Flow over the keel and rudder is
 * what steers, and the same flow keeps the bow from being hauled around by
 * the jib: about four fifths rudder when the boat is barely moving, and
 * nearly all rudder once she is doing five knots. The sail's drive is not
 * part of that limit.
 */

import { driftForces, type DriftConditions, WATERLINE } from './drift'
import type { Pose } from './physics'
import { holdStill } from './ram'
import { rigForce, type SailCommand } from './sail'
import { MS_TO_KN } from './wind'

export interface Drive {
  /** −1 full astern, 0 stop, +1 full ahead. */
  port: number
  starboard: number
  /** −1 hard to port, 0 parallel with the hull, +1 hard to starboard. */
  rudder: number
  /** Sloop autopilot target in world radians. */
  heldYaw?: number | null
}

export const RUDDER_LOCK = (35 * Math.PI) / 180
/** Helm wheel travel at full rudder. More than the blade, like a real reduction. */
export const WHEEL_LOCK = (110 * Math.PI) / 180

const HULL = {
  mass: 11000,
  inertia: 145000,
  /** Newtons from one screw at full ahead. Astern is a fraction of that. */
  ahead: 3900,
  astern: 0.3,
  /** Port screw sits on local +x; starboard is the mirror. Both are aft of midships. */
  screwX: 0.72,
  screwZ: -4.55,
  /** Centre of pressure of the rudder, aft of the origin. */
  rudderZ: -5.7,
  /** Lateral newtons per (m/s)² at 90° of blade, scaled by sin(angle). */
  lift: 30,
  /** Metres per second of wash over the rudder from one screw at full ahead. */
  wash: 3.4,
  dragQuad: 68,
  dragLin: 420,
  /** Extra resistance under power or coasting, half of this at 1 m/s. */
  hullDrag: 900,
  /** Effective drag areas (m²) of the topsides, cabin and bare rig. */
  endArea: 5,
  sideArea: 17,
  /** Centre of windage slightly forward of the keel (m). */
  windArm: 0.3,
  ...WATERLINE.sail,
  /** Effective distance from the pivot to each end's lateral resistance (m). */
  yawArm: 3,
  swayLin: 2200,
  /** Fin side force, newtons per (m/s of sway) per (m/s of forward speed), at full bite. */
  swaySpeed: 48000,
  swayQuad: 9000,
  yawLin: 5200,
  yawSpeed: 3600,
  yawQuad: 18000,
  /**
   * Wave drag, newtons per (m/s)² of speed past `waveOnset`.
   * It is what stops a reach from running away once the sails are drawing.
   * Below the onset it adds nothing, so harbour speeds and a moderate breeze
   * stay on the skin-friction curve.
   */
  wave: 420,
  /** Metres per second. About 17.5 knots. Extra wave-making starts here. */
  waveOnset: 9,
  /** Inward stern walk, newtons, at full astern on one screw. */
  walk: 250,
}

export const SAIL_INERTIA_PER_MASS = HULL.inertia / HULL.mass

/**
 * Share of calm-water resistance kept while a sail is drawing.
 * Surge eases so the boat gathers way. The low-speed part of sway eases
 * too, so with almost no way on the breeze can still push her a little
 * sideways. The fin is separate and is not part of this give. Yaw damping
 * stays put so she does not spin.
 */
const SAILING_SURGE = 0.5
const SAILING_SWAY = 0.3
const SAILING_HOIST = 0.18

/**
 * How much of the fin is in the flow. Almost none below half a knot, all of
 * it by about two and a half knots. A stopped hull can still be blown
 * sideways; once she is moving the keel holds the track.
 */
function keelBite(surgeMs: number) {
  const kn = surgeMs * MS_TO_KN
  const t = clamp((kn - 0.5) / 2, 0, 1)
  return t * t * (3 - 2 * t)
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}

/**
 * Jib's share of the steering when there is no way on. The rest is the rudder.
 * It fades with through-water speed: at five knots the share is about two
 * percent, so the rudder is doing nearly all of the steering.
 */
const JIB_YAW_SHARE_STOPPED = 0.2
const JIB_YAW_FADE_KN = 2.2
/** The capped jib yaw, scaled so the jib is felt a little more in the helm. */
const JIB_HELM = 1.15

/**
 * Integrator guard, metres per second. Hull resistance sets sailing speed.
 * This only stops a stiff frame from running away, and it sits far above a
 * reach in a gale. It is not the old 12 m/s ceiling that pinned every trim
 * at the same 23 knots.
 */
export const SPEED_GUARD = 30

/**
 * Yaw from the jib that the hull will actually accept. `JIB_HELM` lets a
 * little more of that yaw through, so the jib steers more than the cap alone.
 * `wash` is the ahead prop stream over the rudder, same one the blade uses.
 * With neither way nor wash there is nothing for a rudder to push, and the
 * jib does not yaw the boat either.
 */
function jibHelmMoment(jibN: number, speed: number, sway: number, wash: number) {
  const kn = Math.hypot(speed, sway) * MS_TO_KN
  const rudderShare = 1 - JIB_YAW_SHARE_STOPPED * Math.exp(-kn / JIB_YAW_FADE_KN)
  const flow = speed + wash
  const authority = Math.abs(HULL.rudderZ) * Math.sin(RUDDER_LOCK) * HULL.lift * flow * flow
  const cap = (authority * (1 - rudderShare)) / rudderShare
  if (!(cap > 0) || !Number.isFinite(jibN)) return 0
  return JIB_HELM * Math.min(cap, Math.max(-cap, jibN))
}

function engineThrust(throttle: number) {
  // Keep lower orders gentle while retaining full thrust at full ahead.
  const shaped = Math.sign(throttle) * Math.abs(throttle) ** 1.4
  if (shaped >= 0) return shaped * HULL.ahead
  return shaped * HULL.ahead * HULL.astern
}

/** Each clutch releases immediately. Take up the new load from zero
 * when reversing, with up to 0.35 s to reach full revs under bare poles. */
function engage(rpm: number, order: number, slow: number, dt: number) {
  if (order === 0 || slow === 0) return order
  const start = rpm * order > 0 ? Math.abs(rpm) : 0
  return Math.sign(order) * Math.min(Math.abs(order), start + dt / (0.35 * slow))
}

export interface AirDrive extends DriftConditions {
  sail: SailCommand
}

/**
 * Ask for a restoring yaw moment, damping the turn as the bow comes back.
 * Subtract the moment already coming from the sails, wind and screws, then
 * invert the blade's lift curve. Signed flow reverses the helm when backing.
 */
function pilotRudder(pose: Pose, target: number, flow: number, moment: number) {
  if (Math.abs(flow) < 0.05) return 0
  const turn = 2 * Math.PI
  const delta = target - pose.yaw
  const error = delta - turn * Math.round(delta / turn)
  // Critically damped response with a two-second time constant before hull drag.
  const wanted = HULL.inertia * (0.25 * error - pose.yawRate)
  const perSin = HULL.rudderZ * HULL.lift * flow * Math.abs(flow)
  const limit = Math.sin(RUDDER_LOCK)
  return Math.asin(clamp((wanted - moment) / perSin, -limit, limit)) / RUDDER_LOCK
}

/**
 * One explicit step. `pose` is mutated. Collision is the caller's job.
 * Returns the applied rudder for the wheel, wash and fleet.
 * Pass `air` for wind and swell. Without it the water is flat and the air still.
 */
export function stepMotion(
  pose: Pose,
  drive: Drive,
  dt: number,
  air?: AirDrive,
  moored = false,
  shafts?: Pick<Drive, 'port' | 'starboard'>,
) {
  // Keep the running rigging live even alongside. The lines constrain only
  // planar motion, leaving heave, heel and the caller's collision checks live.
  const rig = air ? rigForce(pose, air.wind, air.sail, dt) : null
  if (moored) {
    if (shafts) shafts.port = shafts.starboard = 0
    holdStill(pose)
    return drive.rudder
  }

  const cloth = air ? Math.max(air.sail.hoist, air.sail.jibHoist, air.sail.spinHoist) : 0
  const bare = Math.max(0, 1 - cloth / SAILING_HOIST)
  const bite = keelBite(Math.abs(pose.speed))
  const slow = bare * (1 - bite)
  let port = clamp(drive.port, -1, 1)
  let stbd = clamp(drive.starboard, -1, 1)
  if (shafts) {
    port = shafts.port = engage(shafts.port, port, slow, dt)
    stbd = shafts.starboard = engage(shafts.starboard, stbd, slow, dt)
  }

  const fp = engineThrust(port)
  const fs = engineThrust(stbd)
  let fx = fp + fs
  let fy = 0
  // A forward push on the port side swings the bow to starboard.
  let n = -HULL.screwX * (fp - fs)

  // Ahead wash is what the jib's steering share already uses. Astern wash is
  // the same stream drawn back over the rudder, which sits aft of the screws,
  // so backing does not leave the blade in dead water.
  const aheadWash = HULL.wash * 0.5 * (Math.max(port, 0) + Math.max(stbd, 0))
  // A backing screw draws water forward over the blade. A bit more than the
  // ahead stream, because astern way itself is slower, so the helm still
  // comes around about as fast as it does going forward.
  const asternWash = 1.2 * HULL.wash * 0.5 * (Math.max(-port, 0) + Math.max(-stbd, 0))
  const wash = aheadWash

  if (rig) {
    fx += rig.fx
    fy += rig.fy
    // The main's weather helm stays. Each headsail's geometric yaw is swapped
    // for the share the hull will take up. Only one headsail is set at a time.
    const headsailN = rig.jib.n + rig.spin.n
    n += rig.n - headsailN + jibHelmMoment(headsailN, pose.speed, pose.sway, wash)
  }
  const sailing = cloth > SAILING_HOIST

  // Outward-turning screws walk the stern inward when they run astern.
  const walkFy = (port < 0 ? port * HULL.walk : 0) + (stbd < 0 ? -stbd * HULL.walk : 0)
  fy += walkFy
  n += HULL.screwZ * walkFy

  const u = pose.speed
  const v = pose.sway
  const r = pose.yawRate
  const surgeAbs = Math.abs(u)
  const spd = Math.hypot(u, v)

  // Blend out the bare-poles model as the sail plan and keel take over.
  // No throttle switch: a nudge of a lever should not switch off the breeze.
  const exposure = bare / (1 + (spd / 2) ** 2)
  const coast = 1 / (1 + (aheadWash + asternWash) ** 2)
  if (exposure > 0) {
    // Even pivoting in place, the bow and stern sweep sideways through water.
    // Ease this into the existing powered turn model as prop wash builds.
    const cross = r * HULL.yawArm
    const drag = HULL.swayLin * cross + HULL.swayQuad * cross * Math.abs(cross)
    n -= exposure * HULL.yawArm * drag * coast
  }
  if (air && exposure > 0) {
    const drift = driftForces(pose, air, HULL, exposure)
    fx += drift.surge
    fy += drift.sway
    n += drift.yaw
  }

  // Ahead flow is boat speed plus ahead wash, unchanged. Astern wash comes off
  // so the helm while reversing has the same prop stream it has going ahead.
  const flow = pose.speed + aheadWash - asternWash
  const rudder = drive.heldYaw == null
    ? clamp(drive.rudder, -1, 1)
    : pilotRudder(pose, drive.heldYaw, flow, n)
  const delta = rudder * RUDDER_LOCK
  const sinD = Math.sin(delta)
  // Positive side force is to port. Starboard blade with ahead flow kicks the stern to port.
  const rudderFy = sinD * HULL.lift * flow * Math.abs(flow)
  fy += rudderFy
  n += HULL.rudderZ * rudderFy

  // The linear term is what makes the hull feel reluctant to gather way.
  // A drawing sail eases surge, and eases only the low-speed part of sway,
  // so a nearly stopped boat can still be blown a little sideways. Quadratic
  // drag, plus the wave term once she is really moving, is what sets a top
  // speed — and a better-trimmed sail, pushing harder, settles faster.
  const surgeLin = sailing ? HULL.dragLin * SAILING_SURGE : HULL.dragLin
  const swaySoft = sailing ? SAILING_SWAY : 1
  fx -= HULL.dragQuad * u * surgeAbs + surgeLin * u
  const excess = Math.max(0, surgeAbs - HULL.waveOnset)
  if (excess > 0) fx -= Math.sign(u) * HULL.wave * excess * excess
  // Let momentum decay continuously through dead slow. The extra resistance
  // falls off quadratically, leaving just skin friction at the limit.
  if (!sailing) fx -= HULL.hullDrag * u * surgeAbs / (1 + u * u)
  fx -= HULL.dragQuad * 0.35 * sinD * sinD * u * surgeAbs
  fy -= swaySoft * (HULL.swayLin * v + HULL.swayQuad * v * Math.abs(v))
  n -= (HULL.yawLin + HULL.yawSpeed * surgeAbs) * r + HULL.yawQuad * Math.max(spd, 0.4) * r * Math.abs(r)

  let nu = u + (fx / HULL.mass + v * r) * dt
  // Water carried sideways by the hull and keel adds inertia at low speed.
  const swayStep = dt / (1 + 0.5 * slow)
  let nv = v + (fy / HULL.mass - u * r) * swayStep
  // Implicit fin. The side force is stiff once there is way on, and a long
  // frame must not fling the hull the other way.
  const keel = bite * HULL.swaySpeed * surgeAbs
  nv /= 1 + (keel / HULL.mass) * swayStep
  // As the keel takes hold, distribute some resistance fore and aft.
  // The ends move at v ± arm*r. Their drag difference checks yaw as
  // well as drift, especially through the shift into neutral.
  const turnDrag = slow * coast * keel * HULL.yawArm ** 2
  let nr = (r + (n / HULL.inertia) * dt) / (1 + dt * turnDrag / HULL.inertia)
  nu = clamp(nu, -6, SPEED_GUARD)
  nv = clamp(nv, -4, 4)
  nr = clamp(nr, -1.2, 1.2)
  pose.speed = nu
  pose.sway = nv
  pose.yawRate = nr
  const yawMid = pose.yaw + nr * dt * 0.5
  const c = Math.cos(yawMid)
  const s = Math.sin(yawMid)
  pose.yaw += nr * dt
  pose.x += (s * nu + c * nv) * dt
  pose.z += (c * nu - s * nv) * dt
  return rudder
}
