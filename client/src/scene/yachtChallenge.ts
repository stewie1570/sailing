import type { Phase } from './boat/cradle'
import type { Pose } from './boat/physics'
import { chartToWorld, yachtBerths, type Berth, type ChartSize, type DockBox } from './harborLayout'

type Point = Pick<Pose, 'x' | 'z'>
export const LAUNCH_RADIUS = 120
export const LANDING_RADIUS = 12

// Open water with room to turn Eclipse and lower Triton 94 m astern.
// Coordinates are pixels on the same chart as the yacht piers.
const SITES = [
  [205, 184], [275, 230], [182, 321], [380, 224], [524, 157],
  [215, 470], [320, 560], [435, 540], [640, 565],
  [690, 255], [760, 345], [676, 420], [732, 520],
]
const MISSIONS = ['treasure', 'cable', 'survey', 'cruise'] as const

export function diveSites(map: ChartSize) {
  return SITES.map(([px, py]) => {
    const { x, z } = chartToWorld(map, px, py)
    return { x, z }
  })
}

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

export function chooseYachtRun(map: ChartSize, at: Point, rng: () => number): YachtRun {
  const distance = (p: Point) => Math.hypot(p.x - at.x, p.z - at.z)
  const closest = (a: Point, b: Point) => distance(a) - distance(b)
  const mission = MISSIONS[Math.floor(rng() * MISSIONS.length)]
  if (mission === 'cruise') {
    const [target, destination] = yachtBerths(map).sort(closest)
    return { mission, phase: 'departure', target, destination, site: null }
  }
  // Vary the destination without usually sending the yacht across the lake.
  const nearby = diveSites(map).filter(p => distance(p) >= 400).sort(closest).slice(0, 3)
  const site = nearby[Math.floor(rng() * nearby.length)]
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
