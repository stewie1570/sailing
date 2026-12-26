import type { VesselKind } from './vessel'
import type { MapData } from '../../map/mapData'
import { chartToWorld } from '../harborLayout'

/** Open water just outside West Harbor, bow pointing at the entrance. */
export const SPAWN_CHART: readonly [number, number] = [178, 268]
export const SPAWN_YAW = -Math.PI / 2

export interface Pose {
  x: number
  z: number
  yaw: number
  /** Surge, metres per second, positive ahead. */
  speed: number
  /** Sway, metres per second, positive to port (local +x). */
  sway: number
  /** Yaw rate, radians per second, positive bow to port. */
  yawRate: number
}

export const MOTION = {
  /** Short steps so a slow frame cannot skip through an 8 m finger. */
  maxStep: 0.05,
  maxFrame: 0.1,
}

/** Metres of beam between boats in a room, so the fleet does not spawn inside one hull. */
const FLEET_GAP = 22

export function spawnPose(map: MapData, slot = 0, kind?: VesselKind): Pose {
  const p = chartToWorld(map, SPAWN_CHART[0], SPAWN_CHART[1])
  // Deep water east of the fleet. Leave room for a launch astern
  // and separate adjacent 22.4 m beams, even with all eight seats.
  if (kind === 'eclipse' || kind === 'triton') {
    return { x: p.x + (kind === 'eclipse' ? 150 : 238), z: p.z + 34 * slot,
      yaw: SPAWN_YAW, speed: 0, sway: 0, yawRate: 0 }
  }
  let z = p.z
  // Line the room up along the beam, south of the harbor mouth, and step over any shore.
  for (let n = 0; n < slot; n++) {
    let guard = 0
    do {
      z += FLEET_GAP
      guard++
    } while (guard < 12 && map.isLand(p.x, z))
  }
  return { x: p.x, z, yaw: SPAWN_YAW, speed: 0, sway: 0, yawRate: 0 }
}

/** Camera offset behind the bow, in world metres, for a given yaw. */
export function chaseOffset(yaw: number, back = 12, height = 5.2): { x: number; y: number; z: number } {
  return {
    x: Math.sin(yaw) * -back,
    y: height,
    z: Math.cos(yaw) * -back,
  }
}

/**
 * How far the chase camera trails the heading, in seconds.
 * A steady turn sits this far behind; once the helm is released the view
 * settles on the same angle relative to the boat.
 */
export const CHASE_YAW_LAG = 1

/** First-order lag of a heading toward `target`. `tau` is the time constant in seconds. */
export function chaseYaw(current: number, target: number, dt: number, tau = CHASE_YAW_LAG): number {
  if (!(dt > 0)) return current
  if (!(tau > 0)) return target
  return current + (target - current) * (1 - Math.exp(-dt / tau))
}

/** Rotate a world XZ offset by the same yaw sense as {@link chaseOffset}. */
export function rotateYaw(x: number, z: number, yaw: number): { x: number; z: number } {
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  return { x: x * c + z * s, z: -x * s + z * c }
}

/** Share of the closing speed that comes back off a solid. A heavy hull, not a ball. */
const RESTITUTION = 0.42
/** Slower than this, the hull just stops on the normal so it can lie alongside. */
const BOUNCE_ABOVE = 0.5
/** Share of the along-wall speed kept after a hit. */
const TANGENT_KEEP = 0.78
/** Stand off the skin so the next step does not start inside it. */
const STANDOFF = 0.07
/** A bury deeper than this (metres of keel below the mesh) is pushed back out. */
const BURY_GROUND = 0.22
/** How far one resolution may carry a buried hull back to open water. */
const MAX_EXTRACT = 8
/**
 * How far to look for open water. A short search leaves a long hull frozen
 * when only the bow or stern is on the bottom: the centre can sit tens of
 * metres from water deep enough to float the keel. The same shoal can trap
 * a smaller boat past the old 20 m limit.
 */
const SEARCH = 120
/** How far along the hull a contact pivot may sit, metres from the centre. */
const PIVOT_REACH = 96

export interface HullEmbed {
  /** Metres of skin below the terrain mesh. */
  ground: number
  /** Inside a dock, buoy, beacon, building, or tree. */
  prop: boolean
}

/** Contact model for a hull coming alongside. */
export interface DockContact {
  radius: number
  inertiaPerMass: number
  /** Return the full closing speed at the point of impact, even on hard strikes. */
  elastic: boolean
  obstacle: (x: number, z: number, yaw: number) =>
    ((x: number, z: number, yaw: number) => boolean) | undefined
}

/**
 * Hull resistance and whatever drives this vessel. `advance` is one motion
 * step for the hull that owns the pose — screws and sails, or pods. This
 * function does not know which. On contact the hull is set back on the skin
 * and the closing speed rebounds. A glancing blow keeps sliding. A hull
 * that is already inside the ground or a dock — a hard hit that skipped the
 * skin — is pushed back out instead of being left there with no way on.
 * The search for that open water reaches past a grounded bow or stern, so
 * the end still afloat can move. When the bow or stern is the part touching,
 * yawing about the centre would drive that end further in, so the step is
 * retried as a pivot about the contact and the free end can swing.
 *
 * `probe` on `hit` marks a clearance sample. The hull's own step does not set it,
 * so a ram is only counted for a pose the boat actually tried to reach.
 */
export function integrate(
  pose: Pose,
  dt: number,
  hit: (x: number, z: number, yaw: number, probe?: boolean) => boolean,
  advance: (pose: Pose, dt: number) => void,
  embed?: (x: number, z: number, yaw: number) => HullEmbed,
  dock?: DockContact,
) {
  let remaining = Math.min(Math.max(dt, 0), MOTION.maxFrame)
  let impacts = 0
  while (remaining > 1e-5) {
    const step = Math.min(MOTION.maxStep, remaining)
    remaining -= step
    const prevX = pose.x
    const prevZ = pose.z
    const prevYaw = pose.yaw
    advance(pose, step)
    if (!hit(pose.x, pose.z, pose.yaw)) continue
    const impact = { speed: pose.speed, sway: pose.sway, yawRate: pose.yawRate }
    const endX = pose.x
    const endZ = pose.z
    const endYaw = pose.yaw
    // A second hit in the same frame is a corner. Separate, but don't add another rebound on top.
    const soft = impacts > 0
    if (!settle(pose, prevX, prevZ, prevYaw, endX, endZ, endYaw, impact, hit, embed, soft, dock)) return
    impacts++
    if (impacts >= 3) return
  }
}

function worldVelocity(yaw: number, speed: number, sway: number) {
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  return { x: s * speed + c * sway, z: c * speed - s * sway }
}

function bodyVelocity(yaw: number, vx: number, vz: number) {
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  return {
    speed: Math.min(12, Math.max(-6, s * vx + c * vz)),
    sway: Math.min(4, Math.max(-4, c * vx - s * vz)),
  }
}

/** First open distance along a unit direction, or null when the ray stays inside. */
function firstClear(
  x: number,
  z: number,
  yaw: number,
  dx: number,
  dz: number,
  hit: (x: number, z: number, yaw: number, probe?: boolean) => boolean,
) {
  const reach = SEARCH
  let prev = 0
  const stride = 1
  for (let d = stride; d <= reach + 1e-6; d += stride) {
    const at = Math.min(d, reach)
    if (!hit(x + dx * at, z + dz * at, yaw, true)) {
      let lo = prev
      let hi = at
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) * 0.5
        if (hit(x + dx * mid, z + dz * mid, yaw, true)) lo = mid
        else hi = mid
      }
      return hi
    }
    prev = at
  }
  return null
}

/** Nearest open water from a pose that is already inside something. */
function nearestClear(
  x: number,
  z: number,
  yaw: number,
  hit: (x: number, z: number, yaw: number, probe?: boolean) => boolean,
) {
  let best: { dist: number; nx: number; nz: number } | null = null
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2
    const dx = Math.cos(a)
    const dz = Math.sin(a)
    const dist = firstClear(x, z, yaw, dx, dz, hit)
    if (dist == null) continue
    if (!best || dist < best.dist) best = { dist, nx: dx, nz: dz }
  }
  return best
}

/** Outward normal at a pose that has just cleared a solid. */
function contactNormal(
  x: number,
  z: number,
  yaw: number,
  intoX: number,
  intoZ: number,
  hit: (x: number, z: number, yaw: number, probe?: boolean) => boolean,
  probe = 0.24,
) {
  let sx = 0
  let sz = 0
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    if (hit(x + Math.cos(a) * probe, z + Math.sin(a) * probe, yaw, true)) {
      sx += Math.cos(a)
      sz += Math.sin(a)
    }
  }
  const len = Math.hypot(sx, sz)
  if (len > 0.2) return { nx: -sx / len, nz: -sz / len }
  const into = Math.hypot(intoX, intoZ)
  if (into > 1e-4) return { nx: -intoX / into, nz: -intoZ / into }
  return { nx: 0, nz: -1 }
}

function standOff(
  pose: Pose,
  nx: number,
  nz: number,
  hit: (x: number, z: number, yaw: number, probe?: boolean) => boolean,
  distance = STANDOFF,
) {
  const x = pose.x + nx * distance
  const z = pose.z + nz * distance
  if (!hit(x, z, pose.yaw, true)) {
    pose.x = x
    pose.z = z
  }
}

/** Resolve closing motion at the point touching the dock. An end touching
 * first transfers some of the hull's sideways motion into a turn. */
function resolveDockContact(
  pose: Pose, dock: DockContact, obstacle: (x: number, z: number, yaw: number) => boolean,
  intoX: number, intoZ: number, soft: boolean,
) {
  const { x, z, yaw } = pose
  const { nx, nz } = contactNormal(x, z, yaw, intoX, intoZ, obstacle, 0.01)
  // A small rotation moves the contact into the dock by arm * angle.
  // Measure that distance against the actual hull, even on a round pile.
  // Limit the sweep to a centimetre even at the ends of a long ship.
  const angle = Math.min(0.002, 0.01 / dock.radius)
  function armAt(turn: number) {
    if (!obstacle(x, z, yaw + turn)) return 0
    let lo = 0, hi = dock.radius
    for (let i = 0; i < 7; i++) {
      const arm = (lo + hi) / 2
      if (obstacle(x + nx * angle * arm, z + nz * angle * arm, yaw + turn)) lo = arm
      else hi = arm
    }
    return hi
  }
  const negative = armAt(-angle), positive = armAt(angle)
  // A flat strike spans both sides of the centre. Balance the rebound
  // across that face so a parallel approach doesn't start a turn.
  const arm = dock.elastic && negative > 0 && positive > 0 ? 0 : negative - positive
  const normal = bodyVelocity(yaw, nx, nz)
  const closing = -(normal.speed * pose.speed + normal.sway * pose.sway + arm * pose.yawRate)
  if (!dock.elastic && closing > 1) return false // Use the regular hard strike response.
  // Below 2 cm/s let the hull settle under the swell. Reversing the
  // closing velocity takes twice the impulse needed to stop it.
  const bounce = dock.elastic && !soft && closing >= 0.02
  const impulse = (bounce ? 2 : 1) * Math.max(0, closing) / (1 + arm * arm / dock.inertiaPerMass)
  pose.speed += impulse * normal.speed
  pose.sway += impulse * normal.sway
  pose.yawRate += impulse * arm / dock.inertiaPerMass
  return { nx, nz }
}

/** Reflect the closing speed off an outward normal. A light touch only sheds the inward part. */
function rebound(yaw: number, speed: number, sway: number, nx: number, nz: number, soft: boolean) {
  const v = worldVelocity(yaw, speed, sway)
  const vn = v.x * nx + v.z * nz
  const into = vn < 0 ? vn : 0
  const hard = !soft && -into >= BOUNCE_ABOVE
  const e = hard ? RESTITUTION : 0
  let vx = v.x - (1 + e) * into * nx
  let vz = v.z - (1 + e) * into * nz
  const kept = vx * nx + vz * nz
  const tx = (vx - kept * nx) * TANGENT_KEEP
  const tz = (vz - kept * nz) * TANGENT_KEEP
  vx = kept * nx + tx
  vz = kept * nz + tz
  return { ...bodyVelocity(yaw, vx, vz), hard }
}

function applyRebound(pose: Pose, speed: number, sway: number, yawRate: number, nx: number, nz: number, soft: boolean) {
  const bounced = rebound(pose.yaw, speed, sway, nx, nz, soft)
  pose.speed = bounced.speed
  pose.sway = bounced.sway
  if (bounced.hard) pose.yawRate = yawRate * 0.5
}

/**
 * Centre of a hull that has yawed to `yaw` while the point `station` metres
 * ahead of the old centre stays put. Positive station is toward the bow.
 */
function pivotAt(prevX: number, prevZ: number, prevYaw: number, yaw: number, station: number) {
  const px = prevX + station * Math.sin(prevYaw)
  const pz = prevZ + station * Math.cos(prevYaw)
  return {
    x: px - station * Math.sin(yaw),
    z: pz - station * Math.cos(yaw),
  }
}

/**
 * Yaw to `yaw` about the station nearest the centre that `ok` accepts.
 * A turn about the centre is tried first. When the bow or stern is the
 * contact, that turn drives the touching end in, and a station out toward
 * that end is the one that lets the free end swing.
 */
function pivotPose(
  prevX: number,
  prevZ: number,
  prevYaw: number,
  yaw: number,
  ok: (x: number, z: number, yaw: number) => boolean,
) {
  const at = (station: number) => {
    const p = pivotAt(prevX, prevZ, prevYaw, yaw, station)
    return ok(p.x, p.z, yaw) ? { x: p.x, z: p.z, yaw } : null
  }
  const mid = at(0)
  if (mid) return mid
  let best: { station: number; pose: { x: number; z: number; yaw: number } } | null = null
  for (const sign of [1, -1]) {
    let blockedAt = 0
    let clearAt = 0
    for (let station = 2; station <= PIVOT_REACH; station += 2) {
      if (at(sign * station)) {
        clearAt = station
        break
      }
      blockedAt = station
    }
    if (!clearAt) continue
    let lo = blockedAt
    let hi = clearAt
    for (let i = 0; i < 6; i++) {
      const sample = (lo + hi) * 0.5
      if (at(sign * sample)) hi = sample
      else lo = sample
    }
    const pose = at(sign * hi)
    if (pose && (!best || hi < best.station)) best = { station: hi, pose }
  }
  return best?.pose ?? null
}

/** Largest part of the requested yaw that a pivot can take. */
function recoverPivot(
  prevX: number,
  prevZ: number,
  prevYaw: number,
  endYaw: number,
  ok: (x: number, z: number, yaw: number) => boolean,
) {
  if (Math.abs(endYaw - prevYaw) < 1e-5) return null
  const full = pivotPose(prevX, prevZ, prevYaw, endYaw, ok)
  if (full) return full
  let lo = 0
  let hi = 1
  let best: { x: number; z: number; yaw: number } | null = null
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) * 0.5
    const yaw = prevYaw + (endYaw - prevYaw) * mid
    const pose = pivotPose(prevX, prevZ, prevYaw, yaw, ok)
    if (pose) {
      lo = mid
      best = pose
    } else hi = mid
  }
  return best
}

/**
 * Put the hull back in clear water and set the rebound. False when no clear
 * pose could be found; the hull is left where the step started, with the way off.
 */
function settle(
  pose: Pose,
  prevX: number,
  prevZ: number,
  prevYaw: number,
  endX: number,
  endZ: number,
  endYaw: number,
  impact: { speed: number; sway: number; yawRate: number },
  hit: (x: number, z: number, yaw: number, probe?: boolean) => boolean,
  embed: ((x: number, z: number, yaw: number) => HullEmbed) | undefined,
  soft: boolean,
  dock?: DockContact,
) {
  if (!hit(prevX, prevZ, prevYaw, true)) {
    let lo = 0
    let hi = 1
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) * 0.5
      const x = prevX + (endX - prevX) * mid
      const z = prevZ + (endZ - prevZ) * mid
      const yaw = prevYaw + (endYaw - prevYaw) * mid
      if (hit(x, z, yaw)) hi = mid
      else lo = mid
    }
    pose.x = prevX + (endX - prevX) * lo
    pose.z = prevZ + (endZ - prevZ) * lo
    pose.yaw = prevYaw + (endYaw - prevYaw) * lo
    if (dock && (dock.elastic || Math.hypot(pose.speed, pose.sway) < 1.5)) {
      const dx = endX - prevX, dz = endZ - prevZ
      const obstacle = dock.obstacle(prevX + dx * hi, prevZ + dz * hi, prevYaw + (endYaw - prevYaw) * hi)
      const normal = obstacle && resolveDockContact(pose, dock, obstacle, dx, dz, soft)
      if (normal) {
        standOff(pose, normal.nx, normal.nz, hit, 0.003)
        return true
      }
    }
    const keptYaw = pose.yaw - prevYaw
    const wantYaw = endYaw - prevYaw
    // The sweep scales yaw with the blocked translation, so a bow or stern
    // against a dock throws away the turn that would swing the free end.
    if (Math.abs(wantYaw) > 1e-5 && Math.abs(keptYaw) < Math.abs(wantYaw) * 0.5) {
      const pivoted = recoverPivot(prevX, prevZ, prevYaw, endYaw, (x, z, yaw) => !hit(x, z, yaw, true))
      if (pivoted && Math.abs(pivoted.yaw - prevYaw) > Math.abs(keptYaw) + 1e-6) {
        pose.x = pivoted.x
        pose.z = pivoted.z
        pose.yaw = pivoted.yaw
      }
    }
    if (!hit(pose.x, pose.z, pose.yaw, true)) {
      const normal = contactNormal(pose.x, pose.z, pose.yaw, endX - pose.x, endZ - pose.z, hit)
      standOff(pose, normal.nx, normal.nz, hit)
      applyRebound(pose, impact.speed, impact.sway, impact.yawRate, normal.nx, normal.nz, soft)
      return true
    }
  }

  // The step began inside a solid, or the sweep never found a clear sample.
  const overlap = embed?.(prevX, prevZ, prevYaw) ?? { ground: 0, prop: false }
  // A shoal kiss: the keel is in the mud, but not driven through the bank.
  // Moves that don't bury it further are allowed, so the boat can motor back
  // to deep water. Moves that dig in are refused.
  const kiss = overlap.ground > 0 && overlap.ground < BURY_GROUND && !overlap.prop
  if (kiss && embed) {
    const dug = embed(endX, endZ, endYaw)
    if (dug.ground <= overlap.ground + 1e-4 && !dug.prop) {
      pose.x = endX
      pose.z = endZ
      pose.yaw = endYaw
      return true
    }
    // Yawing about the centre walks the grounded end up the bank. Pivot
    // about that end instead, so the end still afloat can swing.
    const pivoted = recoverPivot(prevX, prevZ, prevYaw, endYaw, (x, z, yaw) => {
      const next = embed(x, z, yaw)
      return next.ground <= overlap.ground + 1e-6 && !next.prop
    })
    if (pivoted) {
      pose.x = pivoted.x
      pose.z = pivoted.z
      pose.yaw = pivoted.yaw
      pose.speed = 0
      pose.sway = 0
      return true
    }
    pose.x = prevX
    pose.z = prevZ
    pose.yaw = prevYaw
    pose.speed = 0
    pose.sway = 0
    return true
  }

  const exit = nearestClear(prevX, prevZ, prevYaw, hit)
  if (!exit) {
    // Still buried, and open water is farther than the search. Keep a move
    // that does not drive the keel deeper or into a dock, so the free end
    // can swing and the hull can motor back toward the lake.
    const before = embed?.(prevX, prevZ, prevYaw)
    const after = embed?.(endX, endZ, endYaw)
    if (before && after && before.ground > 0 && !before.prop
      && after.ground <= before.ground + 1e-4 && !after.prop) {
      pose.x = endX
      pose.z = endZ
      pose.yaw = endYaw
      return true
    }
    if (before && embed && before.ground > 0 && !before.prop) {
      const pivoted = recoverPivot(prevX, prevZ, prevYaw, endYaw, (x, z, yaw) => {
        const next = embed(x, z, yaw)
        return next.ground <= before.ground + 1e-6 && !next.prop
      })
      if (pivoted) {
        pose.x = pivoted.x
        pose.z = pivoted.z
        pose.yaw = pivoted.yaw
        pose.speed = 0
        pose.sway = 0
        return true
      }
    }
    pose.x = prevX
    pose.z = prevZ
    pose.yaw = prevYaw
    pose.speed = 0
    pose.sway = 0
    pose.yawRate = 0
    return false
  }
  const step = Math.min(exit.dist, MAX_EXTRACT)
  pose.x = prevX + exit.nx * step
  pose.z = prevZ + exit.nz * step
  pose.yaw = prevYaw
  const clear = !hit(pose.x, pose.z, pose.yaw, true)
  if (clear) standOff(pose, exit.nx, exit.nz, hit)
  applyRebound(pose, impact.speed, impact.sway, impact.yawRate, exit.nx, exit.nz, soft || !clear)
  return true
}

// Use the midpoint of the original 0.55–1.0 range everywhere. Varying the
// rate by position makes nearby points drift out of phase as time passes.
export const SWELL_RATE = 0.775

/** Dives are measured from the surface. Attenuate wave following underwater. */
export function diveHeight(x: number, z: number, time: number, depth = 0) {
  return swell(x, z, time) * Math.max(0, 1 - depth / 2) - depth
}

/** A falling swell can lower the keel onto a stationary diver between
 * frames. Clear that small overlap vertically before the planar solver
 * searches for a way out sideways. Never force a dive through the bed. */
export function clearDiveCeiling(dive: { depth: number; down: number }, blockedAt: (depth: number) => boolean) {
  if (!blockedAt(dive.depth)) return
  let lo = dive.depth
  let hi = lo + 0.25 // Full peak-to-trough travel of the long swell, plus 1 cm.
  if (blockedAt(hi)) return
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2
    if (blockedAt(mid)) lo = mid
    else hi = mid
  }
  dive.depth = hi
  dive.down = Math.max(0, dive.down)
}

/** Standing swell with a spatial phase offset, mirrored in Water.tsx. */
export function swell(x: number, z: number, t: number): number {
  const a = Math.sin(x * 0.0031 + z * 0.0022)
  const b = Math.sin(-x * 0.0017 + z * 0.0026)
  const phase = a * 1.15 + b * 0.8
  const time = t * SWELL_RATE
  return 0.07 * Math.sin(x * 0.021 + z * 0.013) * Math.sin(time * 0.26 + phase)
    + 0.05 * Math.sin(-x * 0.011 + z * 0.027) * Math.sin(time * 0.18 + phase * 0.67 + 1.7)
}
