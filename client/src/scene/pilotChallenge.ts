import type { BoatSample } from './boat/docking'
import { rotateYaw, type Pose } from './boat/physics'
import { FERRY_BEAM, MOTOR_BEAM } from './boat/vessel'
import { yachtBerths, type ChartSize } from './harborLayout'

export const HOLD_SECONDS = 3
export const PLATFORM_LENGTH = 14
export const PLATFORM_FACE = 13 // metres from Supriya's centreline
const CRUISE = 2.5
const OFFSHORE = 55
const FINAL_APPROACH = 350
const BRAKING_DISTANCE = 50

export interface PilotRun {
  target: 'eclipse' | 'ferry'
  boardingFace: number
  harborName: string
  destination: { x: number; z: number }
  ship: Pose
  remaining: number
  side: 1 | -1 | null
  held: number
}

export function createPilotRun(map: ChartSize, at: Pick<Pose, 'x' | 'z'>, target: PilotRun['target']): PilotRun {
  const distance = (p: { x: number; z: number }) => Math.hypot(p.x - at.x, p.z - at.z)
  const [pier] = yachtBerths(map).sort((a, b) => distance(a) - distance(b))
  // Approach West from the south and East from the north. Keep both
  // boarding points clear of the breakwaters, then crab in parallel to the pier.
  const lake = pier.lake
  const boardingFace = target === 'ferry' ? FERRY_BEAM / 2 : PLATFORM_FACE
  const destination = { x: pier.x + lake * (pier.thickness / 2 + boardingFace + 1), z: pier.z }
  const ship = {
    x: destination.x + lake * OFFSHORE, z: destination.z + lake * 900,
    yaw: lake === 1 ? Math.PI : 0, speed: CRUISE, sway: 0, yawRate: 0,
  }
  // A challenge can also be started out on the approach itself.
  if (distance(ship) < 100) ship.z -= lake * 200
  return { target, boardingFace, harborName: pier.name, destination, ship, remaining: Math.abs(ship.z - pier.z), side: null, held: 0 }
}

function approach(run: PilotRun, dt: number) {
  const { ship, destination } = run
  const lake = Math.sign(ship.z - destination.z)
  // Constant deceleration through the last 50 m.
  ship.speed = CRUISE * Math.min(1, Math.sqrt(run.remaining / BRAKING_DISTANCE))
  run.remaining = Math.max(0, run.remaining - ship.speed * dt)
  const t = Math.min(1, run.remaining / FINAL_APPROACH)
  ship.z = destination.z + lake * run.remaining
  ship.x = destination.x + lake * OFFSHORE * t * t * (3 - 2 * t)
  ship.sway = OFFSHORE * 6 * t * (1 - t) * ship.speed / FINAL_APPROACH
  if (!run.remaining) ship.speed = 0
}

/** Compare velocities in the ship's frame. Shore mooring would stop the outboard. */
function transferSide({ ship, boardingFace }: PilotRun, boat: BoatSample) {
  if (boat.moored || boat.speed <= 0 || ship.speed <= 0) return null
  const offset = rotateYaw(boat.x - ship.x, boat.z - ship.z, -ship.yaw)
  const gap = Math.abs(offset.x) - MOTOR_BEAM / 2 - boardingFace
  if (gap < -0.35 || gap > 1.5 || Math.abs(offset.z) > PLATFORM_LENGTH / 2 - 1) return null
  const angle = boat.yaw - ship.yaw
  if (Math.cos(angle) < Math.cos(Math.PI / 12) || Math.abs(boat.yawRate) > 0.12) return null
  const velocity = rotateYaw(boat.sway, boat.speed, angle)
  if (Math.hypot(velocity.x - ship.sway, velocity.z - ship.speed) > 0.75) return null
  return offset.x > 0 ? 1 : -1
}

export function stepPilotRun(run: PilotRun, boat: BoatSample, dt: number) {
  approach(run, dt)
  const side = transferSide(run, boat)
  if (!side || side !== run.side) run.held = 0
  run.side = side
  if (side) run.held += dt
  if (run.held >= HOLD_SECONDS - 1e-9) return 'done'
  return run.remaining ? 'transfer' : 'missed'
}
