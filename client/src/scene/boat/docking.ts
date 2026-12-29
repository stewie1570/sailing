import type { Berth, DockBox } from '../harborLayout'
import type { Pose } from './physics'
import type { Pods } from './pods'
import { enginesRunning } from './telemetry'
import { FERRY_BEAM, FERRY_LOA, MOTOR_BEAM, MOTOR_LOA, SAIL_LOA, type VesselKind } from './vessel'
import { MS_TO_KN } from './wind'

export interface BoatSample extends Pose {
  engines: boolean
  sails: boolean
  moored: boolean
}

/** Maximum combined surge and sway in m/s. */
const STOP_SPEED = { sail: 1.2 / MS_TO_KN, motor: 1.2 / MS_TO_KN, ferry: 0.22, eclipse: 0.2, triton: 0.18 }
const DOCK_DELAY = 3.5
const STOP_YAW = 0.12
/** Outboard of the dock face and still "right next to" it. */
const FACE_OUT = 2.4
/** A sample may sit slightly inside the pontoon box. The skin stops on the face. */
const FACE_IN = 1.4

const YACHT_HALF_BEAM = 11.2
const SAIL_STATIONS = [-6.2, -3, 0, 3, 6.2]
const SAIL_BEAMS = [-1.8, 0, 1.8]
const MOTOR_SAMPLES = {
  stations: [-MOTOR_LOA / 2, -1.8, 0, 1.8, 3.2],
  beams: [-MOTOR_BEAM / 2, 0, MOTOR_BEAM / 2],
}
const FERRY_BOW = FERRY_LOA / 2 - 1.2
const FERRY_STATIONS = [-FERRY_BOW, -FERRY_BOW * 0.45, 0, FERRY_BOW * 0.45, FERRY_BOW]
const FERRY_BEAMS = [-(FERRY_BEAM / 2 - 0.8), 0, FERRY_BEAM / 2 - 0.8]

function hullSamples(kind: VesselKind) {
  if (kind === 'eclipse') return { stations: [-57, -42, -27, -12, 3, 18, 32], beams: [-YACHT_HALF_BEAM, YACHT_HALF_BEAM] }
  if (kind === 'triton') return { stations: [-1.9, 0, 1.9], beams: [-1.5, 0, 1.5] }
  if (kind === 'motor') return MOTOR_SAMPLES
  return kind === 'ferry'
    ? { stations: FERRY_STATIONS, beams: FERRY_BEAMS }
    : { stations: SAIL_STATIONS, beams: SAIL_BEAMS }
}

export function sailsSet(hoist: number, jibHoist: number, spinHoist: number) {
  return Math.max(hoist, jibHoist, spinHoist) > 0.04
}

type Engines = { port: number; starboard: number }
type Sails = { hoist: number; jibHoist: number; spinHoist: number }

/** The HUD and the lines use the same decision. Null is out of range. */
export type DockingStatus =
  | { state: 'near' }
  | { state: 'countdown'; seconds: number }
  | { state: 'moored'; dock: DockBox }
  | null

export function createDockingTimer() {
  const tick = dockingTimer('sail')
  return (now: number, docks: readonly DockBox[], pose: Pose, drive: Engines, sail: Sails) =>
    tick(now, docks, pose, enginesRunning(drive.port, drive.starboard), sailsSet(sail.hoist, sail.jibHoist, sail.spinHoist))
}

export function createMotorDockingTimer() {
  const tick = dockingTimer('motor')
  return (now: number, docks: readonly DockBox[], pose: Pose, throttle: number) =>
    tick(now, docks, pose, enginesRunning(throttle, 0), false)
}

export function createFerryDockingTimer() {
  const tick = dockingTimer('ferry')
  return (now: number, docks: readonly DockBox[], pose: Pose, pods: Pick<Pods, 'bowThrust' | 'sternThrust'>) =>
    tick(now, docks, pose, enginesRunning(pods.bowThrust, pods.sternThrust), false)
}

/** One clock per hull. All docking conditions must hold continuously. */
export function dockingTimer(kind: VesselKind) {
  let started: number | null = null
  return (now: number, docks: readonly DockBox[], pose: Pose, engines: boolean, sails: boolean): DockingStatus => {
    const dock = nearestDock(docks, pose, kind)
    if (!dock) {
      started = null
      return null
    }
    if (!stoppedForDocking(pose, engines, sails, kind)) {
      started = null
      return { state: 'near' }
    }
    started ??= now
    const seconds = DOCK_DELAY - (now - started)
    return seconds > 0 ? { state: 'countdown', seconds } : { state: 'moored', dock }
  }
}

export function stoppedForDocking(pose: Pose, engines: boolean, sails: boolean, kind: VesselKind) {
  return !engines && !sails && Math.hypot(pose.speed, pose.sway) <= STOP_SPEED[kind]
    && Math.abs(pose.yawRate) <= (kind === 'eclipse' ? 0.004 : STOP_YAW)
}

type Dock = Pick<Berth, 'x' | 'z' | 'rotationY' | 'length' | 'thickness'>

/** Winch the yacht broadside without changing its position along the pier.
 * Run inside the normal collision sweep, with the drives at rest. */
export function haulAlongside(pose: Pose, dock: Dock, dt: number) {
  const nx = Math.sin(dock.rotationY), nz = Math.cos(dock.rotationY)
  const across = (pose.x - dock.x) * nx + (pose.z - dock.z) * nz
  const gap = Math.abs(across) - dock.thickness / 2 - YACHT_HALF_BEAM - 0.04
  // Either heading along the pier is valid. Limit rotation by the travel
  // of the bow so the far end swings in gently on angled approaches.
  const relative = pose.yaw - dock.rotationY
  const angle = Math.atan(Math.cos(relative) / Math.sin(relative))
  const fraction = Math.min(1, dt / Math.max(0.001, Math.abs(gap), 81.25 * Math.abs(angle)))
  const pull = Math.sign(across) * gap * fraction
  pose.x -= nx * pull
  pose.z -= nz * pull
  pose.yaw += angle * fraction
}

/**
 * Nearest hull sample within reach, in metres. A parcel restricts the search
 * to one stretch of the long face. Lines can also go on at a dock end.
 */
export function dockGap(dock: Dock, pose: Pose, kind: VesselKind, parcel?: { along: number; reach: number }) {
  const dx = pose.x - dock.x
  const dz = pose.z - dock.z
  const c = Math.cos(dock.rotationY)
  const s = Math.sin(dock.rotationY)
  const along = dx * c - dz * s
  const across = dx * s + dz * c
  const cos = Math.cos(pose.yaw - dock.rotationY)
  const sin = Math.sin(pose.yaw - dock.rotationY)
  const { stations, beams } = hullSamples(kind)
  let gap = Infinity
  for (const lz of stations) {
    for (const lx of beams) {
      const x = along + lx * cos + lz * sin
      const z = across - lx * sin + lz * cos
      const side = Math.abs(z) - dock.thickness / 2
      if (parcel && Math.abs(x - parcel.along) > parcel.reach) continue
      const end = Math.abs(x) - dock.length / 2
      const off = parcel ? side : Math.max(side, end)
      if (off < -FACE_IN || off > FACE_OUT) continue
      // Outside a corner, measure to the corner, not the extended face.
      const distance = !parcel && side > 0 && end > 0 ? Math.hypot(side, end) : Math.abs(off)
      if (distance <= FACE_OUT) gap = Math.min(gap, distance)
    }
  }
  return gap
}

/** Sloops and motorboats can use any wooden dock. Ferries can only tie up at the terminals. */
function nearestDock(docks: readonly DockBox[], pose: Pose, kind: VesselKind) {
  const length = kind === 'eclipse' ? 162.5 : kind === 'triton' ? 4.55 :
    kind === 'ferry' ? FERRY_LOA : kind === 'motor' ? MOTOR_LOA : SAIL_LOA
  let nearest: DockBox | null = null
  let best = Infinity
  for (const dock of docks) {
    if (kind === 'eclipse' && (dock.length < 35 || Math.abs(Math.cos(pose.yaw - dock.rotationY)) > 0.25)) continue
    if (dock.kind === 'mole' || (kind === 'ferry' && !dock.ferryTerminal)) continue
    // Reject distant boxes before transforming the hull into dock space.
    const range = (dock.length + dock.thickness + length) / 2 + FACE_OUT
    if (Math.abs(pose.x - dock.x) > range || Math.abs(pose.z - dock.z) > range) continue
    const gap = dockGap(dock, pose, kind)
    if (gap < best) {
      best = gap
      nearest = dock
    }
  }
  return nearest
}
