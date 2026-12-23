import type { ShipMessage } from '../../net/protocol'
import { blocked, hullPenetration, type ColliderWorld } from './collision'
import { subState, type SubState } from './expeditionDynamics'
import { diveHeight, rotateYaw, type Pose } from './physics'
import { resumeBerth } from './ram'
import { hullShape } from './shapes'

function aft(ship: ShipMessage, distance: number) {
  const offset = rotateYaw(0, -distance, ship.yaw)
  return { x: ship.x + offset.x, z: ship.z + offset.z, yaw: ship.yaw }
}

const slow = (p: Pick<Pose, 'speed' | 'sway'>) => Math.hypot(p.speed, p.sway) <= 0.35
const gap = (a: Pick<Pose, 'x' | 'z'>, b: Pick<Pose, 'x' | 'z'>) => Math.hypot(a.x - b.x, a.z - b.z)

function launchClear(world: ColliderWorld, site: ReturnType<typeof aft>, fleet: ShipMessage[], time: number) {
  const { x, z, yaw } = site
  const y = diveHeight(x, z, time)
  return !blocked(world, x, z, yaw, y) && !fleet.some(s => !s.carrier && hullPenetration(
    world.shape, x, z, yaw, y, s.x, s.z, s.yaw,
    diveHeight(s.x, s.z, time, s.depth) - s.sink, 0.001, hullShape(s.kind),
  ) > 0)
}

export interface Transfer {
  target: string
  label: string
  enabled: boolean
}

/** The sub pilot owns the transfer. Only the initial berth allows boarding
 * across slots. After departure, come to rest at the transom to be lifted. */
export function transfer(sub: SubState, pose: Pose, origin: Pose, fleet: ShipMessage[],
  id: string, world: ColliderWorld, time: number, request?: string): Transfer | null {
  if (sub.carrier) {
    const ship = fleet.find(s => s.playerId === sub.carrier && s.kind === 'eclipse' && !s.sink)
    // Stable tie-break if two observers board on the same packet.
    if (!ship || fleet.some(s => s.carrier === sub.carrier && s.playerId < id)) {
      Object.assign(sub, subState())
      resumeBerth(pose, origin)
      return null
    }
    resumeBerth(pose, aft(ship, 70))
    const site = aft(ship, 88)
    const clear = slow(ship) && launchClear(world, site, fleet, time)
    if (clear && request === 'launch') {
      resumeBerth(pose, site)
      sub.carrier = undefined
      return null
    }
    return { target: 'launch', enabled: clear, label: clear ? 'Launch astern'
      : slow(ship) ? 'Launch blocked' : 'Stop Eclipse to launch' }
  }
  if (!slow(pose) || sub.depth > 0.1 || Math.abs(sub.down) > 0.1) return null
  const boarding = gap(pose, origin) < 3
  let best = boarding ? 260 : 12
  let carrier: ShipMessage | undefined
  for (const s of fleet) {
    if (s.kind !== 'eclipse' || s.sink || !slow(s) || fleet.some(other => other.carrier === s.playerId)) continue
    const range = gap(pose, aft(s, 88))
    if (range < best) {
      best = range
      carrier = s
    }
  }
  if (!carrier) return null
  if (request === carrier.playerId) {
    Object.assign(sub, subState(), { carrier: carrier.playerId })
    resumeBerth(pose, aft(carrier, 70))
    return null
  }
  return { target: carrier.playerId, enabled: true,
    label: (boarding ? 'Board Eclipse' : 'Recover aboard Eclipse') + ' · ' + carrier.name }
}
