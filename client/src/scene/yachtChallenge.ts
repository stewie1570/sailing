import type { Phase } from './boat/cradle'
import type { Pose } from './boat/physics'
import { diveSites, LAUNCH_RADIUS, type YachtChart } from './diveSites'
import { yachtBerths, type Berth, type DockBox } from './harborLayout'

export { diveSites, LAUNCH_RADIUS }

type Point = Pick<Pose, 'x' | 'z'>
export const LANDING_RADIUS = 12

const MISSIONS = ['treasure', 'cable', 'survey', 'cruise'] as const

export type YachtRun = {
  mission: 'cruise'
  phase: 'departure' | 'arrival' | 'done'
  target: Berth
  destination: Berth
  site: null
} | {
  mission: Exclude<typeof MISSIONS[number], 'cruise'>
  phase: 'approach' | 'launch' | 'dive' | 'recall' | 'done'
  target: null
  site: Point
}

export function chooseYachtRun(map: YachtChart, at: Point, rng: () => number): YachtRun | null {
  const distance = (p: Point) => Math.hypot(p.x - at.x, p.z - at.z)
  const mission = MISSIONS[Math.floor(rng() * MISSIONS.length)]
  if (mission === 'cruise') {
    const [target, ...others] = yachtBerths(map).sort((a, b) => distance(a) - distance(b))
    const destination = others[Math.floor(rng() * others.length)]
    return { mission, phase: 'departure', target, destination, site: null }
  }
  // Keep a sailing leg, then give every remaining site the same chance.
  const pool = diveSites(map).filter(p => distance(p) >= 400)
  if (!pool.length) return null
  const site = pool[Math.floor(rng() * pool.length)]
  return { mission, phase: 'approach', target: null, site }
}

export interface YachtSample {
  ship: Point
  dock: DockBox | null
  cradle: Phase
  tender: Point
  landed: boolean
}

export function advanceYachtRun(run: YachtRun, sample: YachtSample): YachtRun {
  if (run.phase === 'done') return run
  const { ship, dock, cradle, tender, landed } = sample
  if (run.mission === 'cruise') {
    // The yacht's own mooring timer already checks alignment, speed and all drives.
    if (cradle !== 'aboard' || dock?.yachtPier !== 'berth' ||
        dock.x !== run.target.x || dock.z !== run.target.z) return run
    return run.phase === 'departure'
      ? { ...run, phase: 'arrival', target: run.destination }
      : { ...run, phase: 'done' }
  }

  // Eclipse stays anchored from launch through recovery. A launch elsewhere
  // must be recovered before the skipper can move the yacht into range.
  const { x, z } = run.site
  const near = Math.hypot(ship.x - x, ship.z - z) <= LAUNCH_RADIUS
  const phase = cradle === 'away' ? (near ? 'dive' : 'recall') : (near ? 'launch' : 'approach')
  if (phase === 'dive' && landed && Math.hypot(tender.x - x, tender.z - z) <= LANDING_RADIUS) {
    return { ...run, phase: 'done' }
  }
  return phase === run.phase ? run : { ...run, phase }
}
