import { useSyncExternalStore } from 'react'
import { telemetry } from './boat/telemetry'
import { dockGap, stoppedForDocking, type BoatSample } from './boat/docking'
import { createPilotRun, stepPilotRun, type PilotRun } from './pilotChallenge'
import type { YachtChart } from './diveSites'
import { advanceYachtRun, chooseYachtRun, type YachtRun, type YachtSample } from './yachtChallenge'
import { getVessel, type VesselKind } from './boat/vessel'
import { fingerBerths, linkspanBerths, type Berth } from './harborLayout'

/**
 * A delivery run starts in the nearest harbour. A sloop picks up at the
 * nearest parcel dock there. Motorboats and ferries draw a random dock.
 * Mooring beside the cargo puts it on deck. The run then points at
 * another harbour. Mooring at the destination sets the cargo down and
 * freezes the clock. A finger whose deck is on the shore is left out,
 * and so is any dock with no open side.
 * A linkspan may sit on the beach; it stays in the draw when the boat can
 * meet it from the water.
 */

export type { BoatSample } from './boat/docking'

export interface DockCargo {
  x: number
  y: number
  z: number
  rotationY: number
}

export interface ChallengeView {
  pilot: PilotRun | null
  phase: 'idle' | 'transfer' | 'missed' | DeliveryRun['phase'] | YachtRun['phase']
  yacht: YachtRun | null
  harborName: string
  startedAt: number
  finishedAt: number | null
  /** Current dock for deliveries and cruises. */
  target: Berth | null
  /** Where the cargo is drawn. A sailboat carries one parcel; a ferry carries cars. */
  cargo: 'none' | 'dock' | 'deck'
  dockCargo: DockCargo | null
  /** Which hull started the run. The sailboat path stays a parcel. */
  kind: VesselKind
}

interface ChallengeChart extends YachtChart {
  harbors?: readonly { name: string; x?: number; z?: number }[]
  isLand?: (x: number, z: number) => boolean
}

interface Ground {
  isLand(x: number, z: number): boolean
  heightAt(x: number, z: number): number
}

interface RunClock {
  startedAt: number
  finishedAt: number | null
}

type ChallengeRun =
  | DeliveryRun
  | (RunClock & { yacht: YachtRun })
  | (RunClock & { pilot: PilotRun; phase: ReturnType<typeof stepPilotRun> })

interface DeliveryRun extends RunClock {
  phase: 'pickup' | 'carry' | 'done'
  pickup: Berth
  delivery: Berth | null
  dwell: number
  berths: readonly Berth[]
  rng: () => number
  kind: VesselKind
}

/** How long the hull must stay stopped beside the parcel. */
const DWELL = 0.5
/** Along the finger, how close a hull sample must be to the parcel. */
const ALONG_REACH = 2.8
/** Fraction of the finger length from the centre toward the tip. Clears the walkway. */
const PACKAGE_FRAC = 0.18

const IDLE: ChallengeView = {
  phase: 'idle',
  pilot: null,
  yacht: null,
  harborName: '',
  startedAt: 0,
  finishedAt: null,
  target: null,
  cargo: 'none',
  dockCargo: null,
  kind: 'sail',
}

let chart: YachtChart | null = null
let sailBerths: readonly Berth[] | null = null
let ferryBerths: readonly Berth[] | null = null
let harborMarks: readonly { x?: number; z?: number }[] = []
let run: ChallengeRun | null = null
let view: ChallengeView = IDLE
const listeners = new Set<() => void>()

/** Ground above this, in metres, is shore or a bank. The pontoon deck is only 0.9 m tall. */
const SHORE = 0.15

function onShore(ground: Ground, x: number, z: number) {
  return ground.isLand(x, z) || ground.heightAt(x, z) > SHORE
}

/**
 * A dock the boat can use. A finger has to lie in the water. A linkspan is a
 * quay, so its deck may be on the beach; the boat only needs open water on
 * the side it approaches from. Land on both sides leaves either one out.
 */
export function berthReachable(berth: Berth, ground: Ground, landing: 'finger' | 'quay' = 'finger') {
  const parcel = packageAlong(berth)
  const limit = berth.length / 2 - 1
  const clamp = (along: number) => Math.min(limit, Math.max(-limit, along))
  if (landing === 'finger') {
    for (let along = parcel - 7; along <= parcel + 7; along += 3.5) {
      const p = dockPoint(berth, clamp(along))
      if (onShore(ground, p.x, p.z)) return false
    }
  }
  const face = berth.thickness / 2
  const sideClear = (side: 1 | -1) => {
    for (const along of [parcel - 5, parcel, parcel + 5]) {
      for (const off of [face + 4, face + 12, face + 20]) {
        const p = dockPoint(berth, clamp(along), side * off)
        if (onShore(ground, p.x, p.z)) return false
      }
    }
    return true
  }
  return sideClear(1) || sideClear(-1)
}

function usable(berths: readonly Berth[], ground: Ground | null, landing: 'finger' | 'quay') {
  return ground ? berths.filter((berth) => berthReachable(berth, ground, landing)) : berths
}

export function bindChallengeChart(map: ChallengeChart | null) {
  chart = map
  if (!map) {
    sailBerths = null
    ferryBerths = null
    harborMarks = []
    return
  }
  const ground = map.isLand && map.heightAt
    ? { isLand: map.isLand.bind(map), heightAt: map.heightAt.bind(map) }
    : null
  sailBerths = usable(fingerBerths(map), ground, 'finger')
  ferryBerths = usable(linkspanBerths(map), ground, 'quay')
  harborMarks = map.harbors ?? []
}

/** Harbour mark nearest the boat. Falls back when the chart has no positions. */
function harborNear(berths: readonly Berth[], x: number, z: number) {
  let best: number | null = null
  let bestD = Infinity
  harborMarks.forEach((mark, id) => {
    if (typeof mark.x !== 'number' || typeof mark.z !== 'number') return
    const d = Math.hypot(mark.x - x, mark.z - z)
    if (d < bestD) {
      bestD = d
      best = id
    }
  })
  return best ?? nearestHarbor(berths, x, z)
}

/** Harbour whose marked centre, or the middle of its slips, is nearer the boat. */
export function nearestHarbor(berths: readonly Berth[], x: number, z: number, harbors: readonly { x?: number; z?: number }[] = []) {
  const ids = [...new Set(berths.map((berth) => berth.harbor))].sort((a, b) => a - b)
  let best = ids[0] ?? 0
  let bestD = Infinity
  for (const id of ids) {
    const named = harbors[id]
    let cx = named?.x
    let cz = named?.z
    if (typeof cx !== 'number' || typeof cz !== 'number') {
      const group = berths.filter((berth) => berth.harbor === id)
      cx = group.reduce((sum, berth) => sum + berth.x, 0) / group.length
      cz = group.reduce((sum, berth) => sum + berth.z, 0) / group.length
    }
    const d = Math.hypot(cx - x, cz - z)
    if (d < bestD) {
      bestD = d
      best = id
    }
  }
  return best
}

export function packageAlong(berth: Berth) {
  return berth.length * PACKAGE_FRAC
}

/** World point on the finger. `along` is toward the tip, `across` is to the finger's side. */
export function dockPoint(berth: Pick<Berth, 'x' | 'z' | 'rotationY'>, along: number, across = 0) {
  const c = Math.cos(berth.rotationY)
  const s = Math.sin(berth.rotationY)
  return {
    x: berth.x + along * c + across * s,
    z: berth.z - along * s + across * c,
  }
}

export function packageWorld(berth: Berth): DockCargo {
  const p = dockPoint(berth, packageAlong(berth))
  return { x: p.x, y: berth.y + berth.height, z: p.z, rotationY: berth.rotationY }
}

export function berthEnds(berth: Berth) {
  const half = berth.length / 2
  const a = dockPoint(berth, -half)
  const b = dockPoint(berth, half)
  return { x0: a.x, z0: a.z, x1: b.x, z1: b.z }
}

/** A stopped hull lying parallel to the finger, just clear of the face, abreast of the parcel. */
export function alongsidePose(berth: Berth, side: 1 | -1 = 1) {
  const across = side * (berth.thickness / 2 + 2.6)
  const p = dockPoint(berth, packageAlong(berth), across)
  return { x: p.x, z: p.z, yaw: berth.rotationY + Math.PI / 2 }
}

/** Cargo can move only after the hull is tied up within reach of it. */
export function besidePackage(berth: Berth, pose: BoatSample, kind: VesselKind = 'sail') {
  if (!pose.moored) return false
  if (!stoppedForDocking(pose, pose.engines, pose.sails, kind)) return false
  const parcel = { along: packageAlong(berth), reach: ALONG_REACH }
  return Number.isFinite(dockGap(berth, pose, kind, parcel))
}

function nearestPickup(berths: readonly Berth[], at: { x: number; z: number }) {
  let closest: Berth | null = null
  let distance = Infinity
  for (const berth of berths) {
    const parcel = packageWorld(berth)
    const d = Math.hypot(parcel.x - at.x, parcel.z - at.z)
    if (d < distance) {
      closest = berth
      distance = d
    }
  }
  return closest
}

function pickRandom<T>(pool: readonly T[], rng: () => number) {
  if (pool.length === 0) return null
  const i = Math.min(pool.length - 1, Math.max(0, Math.floor(rng() * pool.length)))
  return pool[i]
}

function toView(current: ChallengeRun | null): ChallengeView {
  if (!current) return IDLE
  if ('pilot' in current) {
    return { ...IDLE, ...current, kind: 'motor', harborName: current.pilot.harborName }
  }
  if ('yacht' in current) {
    const { yacht, startedAt, finishedAt } = current
    return {
      ...IDLE, kind: 'eclipse', yacht, phase: yacht.phase, startedAt, finishedAt,
      target: yacht.target, harborName: yacht.target?.name ?? '',
    }
  }
  const target = current.phase === 'pickup' ? current.pickup : current.delivery
  return {
    phase: current.phase,
    pilot: null,
    yacht: null,
    harborName: target?.name ?? '',
    startedAt: current.startedAt,
    finishedAt: current.finishedAt,
    target,
    cargo: current.phase === 'carry' ? 'deck' : 'dock',
    dockCargo: target && current.phase !== 'carry' ? packageWorld(target) : null,
    kind: current.kind,
  }
}

function publish() {
  view = toView(run)
  for (const listener of listeners) listener()
}

export function getChallenge() {
  return view
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useChallenge() {
  return useSyncExternalStore(subscribe, getChallenge)
}

export function startChallenge(
  now = performance.now(),
  rng: () => number = Math.random,
  at: { x: number; z: number } = telemetry,
  kind: VesselKind = getVessel(),
) {
  if (!chart || kind === 'triton') return false
  if (kind === 'eclipse') {
    const yacht = chooseYachtRun(chart, at, rng)
    if (!yacht) return false
    run = { yacht, startedAt: now, finishedAt: null }
    publish()
    return true
  }
  const draw = kind === 'motor' ? rng() : 0
  if (draw >= 1 / 3) {
    const target = draw < 2 / 3 ? 'eclipse' : 'ferry'
    run = { pilot: createPilotRun(chart, at, target), phase: 'transfer', startedAt: now, finishedAt: null }
    publish()
    return true
  }
  const chartBerths = kind === 'ferry' ? ferryBerths : sailBerths
  if (!chartBerths || chartBerths.length === 0) return false
  // If the nearest harbour is closed, decline the run instead of moving pickup.
  const harbor = harborNear(chartBerths, at.x, at.z)
  const local = chartBerths.filter(berth => berth.harbor === harbor)
  const pickup = kind === 'sail' ? nearestPickup(local, at) : pickRandom(local, rng)
  if (!pickup) return false
  run = {
    phase: 'pickup',
    startedAt: now,
    finishedAt: null,
    pickup,
    delivery: null,
    dwell: 0,
    berths: chartBerths,
    rng,
    kind,
  }
  publish()
  return true
}

export function stepYachtChallenge(sample: YachtSample, now = performance.now()) {
  if (!run || !('yacht' in run)) return
  const next = advanceYachtRun(run.yacht, sample)
  if (next === run.yacht) return
  run.yacht = next
  if (next.phase === 'done') run.finishedAt = now
  publish()
}

export function stepChallenge(pose: BoatSample, dt: number, now = performance.now()) {
  if (!run || 'yacht' in run || run.phase === 'done') return
  const step = Math.min(Math.max(dt, 0), 0.1)
  if ('pilot' in run) {
    if (run.phase === 'missed') return
    run.phase = stepPilotRun(run.pilot, pose, step)
    if (run.phase !== 'transfer') {
      run.finishedAt = now
      publish()
    }
    return
  }
  const berth = run.phase === 'pickup' ? run.pickup : run.delivery
  if (berth && besidePackage(berth, pose, run.kind)) run.dwell = Math.min(DWELL, run.dwell + step)
  else run.dwell = Math.max(0, run.dwell - step * 3)
  if (run.dwell < DWELL) return
  run.dwell = 0
  if (run.phase === 'pickup') {
    const from = run.pickup.harbor
    let destinations = run.berths.filter(berth => berth.harbor !== from)
    if (run.kind === 'sail') {
      // Draw the harbour first so a larger marina gets no extra chances.
      const harbors = [...new Set(destinations.map(berth => berth.harbor))]
      const harbor = pickRandom(harbors, run.rng)
      destinations = destinations.filter(berth => berth.harbor === harbor)
    }
    const delivery = pickRandom(destinations, run.rng)
    if (!delivery) return
    run.delivery = delivery
    run.phase = 'carry'
  } else {
    run.phase = 'done'
    run.finishedAt = now
  }
  publish()
}

export function dismissChallenge() {
  if (!run) return
  run = null
  publish()
}

export function resetChallenge() {
  if (!run && view === IDLE) return
  run = null
  publish()
}

export function formatDuration(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const parts: string[] = []
  if (hours > 0) parts.push(unit(hours, 'hour'))
  if (minutes > 0) parts.push(unit(minutes, 'minute'))
  if (seconds > 0 || parts.length === 0) parts.push(unit(seconds, 'second'))
  return parts.join(' ')
}

function unit(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}
