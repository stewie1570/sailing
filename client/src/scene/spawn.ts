import type { MapData } from '../map/mapData'
import { MAX_SAILORS } from '../net/protocol'
import type { Pose } from './boat/physics'
import { diveSites } from './diveSites'

export type GameStart = { map: MapData; spawn: Pose }
type Point = Pick<Pose, 'x' | 'z'>

// Enough space for two 162.5 m yachts, including a tender 94 m astern.
const MIN_SEPARATION = 200

function separated(a: Point, b: Point) {
  return (a.x - b.x) ** 2 + (a.z - b.z) ** 2 >= MIN_SEPARATION ** 2
}

/** All hulls can turn and leave from the connected deep water used for dives. */
export function spawnPose(map: MapData, slot?: number, fleet: readonly Point[] = [], random = Math.random): Pose | null {
  let sites = diveSites(map)
  if (slot !== undefined) {
    // Every client visits sites in the same order. Space them out before
    // dividing them among seats, even if no ship packets have arrived yet.
    const spaced: Point[] = []
    for (const site of sites) {
      if (spaced.every(other => separated(site, other))) spaced.push(site)
    }
    sites = spaced.filter((_, i) => i % MAX_SAILORS === slot)
  }
  // An earlier arrival may have sailed away from its original position.
  const free = fleet.length ? sites.filter(site => fleet.every(ship => separated(site, ship))) : sites
  if (!free.length) return null
  const { x, z } = free[Math.floor(random() * free.length)]
  return { x, z, yaw: -Math.PI / 2, speed: 0, sway: 0, yawRate: 0 }
}
