import { beforeEach, describe, expect, it } from 'vitest'
import { CARGO_DECK } from './boat/geometry'
import {
  alongsidePose,
  berthEnds,
  berthReachable,
  besidePackage,
  bindChallengeChart,
  dismissChallenge,
  dockPoint,
  formatDuration,
  getChallenge,
  nearestHarbor,
  packageAlong,
  packageWorld,
  resetChallenge,
  startChallenge,
  stepChallenge,
  stepYachtChallenge,
  type BoatSample,
} from './challenge'
import type { MapData } from '../map/mapData'
import { diveSites, LANDING_RADIUS, LAUNCH_RADIUS, type YachtSample } from './yachtChallenge'
import { FERRY_LOA } from './boat/vessel'
import { dockBoxes, fingerBerths, linkspanBerths, type Berth } from './harborLayout'

const CHART = {
  metersPerPixel: 7.766666666666667,
  width: 1024,
  height: 768,
  harbors: [
    { name: 'West Harbor', x: -3277.5, z: -1149.5 },
    { name: 'East Harbor', x: 2842.6, z: 1087.3 },
    { name: 'Island Harbor', x: -1297, z: 7.8 },
  ],
}

const WEST = { x: -4000, z: -1500 }
const EAST = { x: 4000, z: 1500 }

function stopped(pose: { x: number; z: number; yaw: number }, speed = 0): BoatSample {
  return { ...pose, speed, sway: 0, yawRate: 0, engines: false, sails: false, moored: true }
}

function frameOf(berth: Berth, x: number, z: number) {
  const dx = x - berth.x
  const dz = z - berth.z
  const c = Math.cos(berth.rotationY)
  const s = Math.sin(berth.rotationY)
  return { along: dx * c - dz * s, across: dx * s + dz * c }
}

function acrossOf(berth: Berth, x: number, z: number) {
  return frameOf(berth, x, z).across
}

function bowOn(berth: Berth, side: 1 | -1): BoatSample {
  const bow = 6.2
  const across = side * (berth.thickness / 2 + 0.4 + bow)
  const p = dockPoint(berth, packageAlong(berth), across)
  const yaw = side > 0 ? berth.rotationY + Math.PI : berth.rotationY
  return stopped({ x: p.x, z: p.z, yaw })
}

describe('finger berths', () => {
  const berths = fingerBerths(CHART)

  it('has slips in all harbours', () => {
    expect(berths.filter((berth) => berth.harbor === 0).length).toBeGreaterThan(4)
    expect(berths.filter((berth) => berth.harbor === 1).length).toBeGreaterThan(4)
    expect(berths.filter((berth) => berth.harbor === 2).length).toBeGreaterThan(4)
    expect(berths[0]?.name).toBe('West Harbor')
    expect(berths.find((berth) => berth.harbor === 1)?.name).toBe('East Harbor')
  })

  it('puts the parcel on the pontoon, toward the tip', () => {
    for (const berth of berths) {
      const along = packageAlong(berth)
      expect(along).toBeGreaterThan(0)
      expect(along).toBeLessThan(berth.length / 2 - 1)
      const spot = packageWorld(berth)
      expect(spot.y).toBeCloseTo(berth.y + berth.height)
      const back = dockPoint(berth, along)
      expect(spot.x).toBeCloseTo(back.x)
      expect(spot.z).toBeCloseTo(back.z)
      const ends = berthEnds(berth)
      expect(Math.hypot(ends.x1 - ends.x0, ends.z1 - ends.z0)).toBeCloseTo(berth.length, 5)
    }
  })
})

describe('beside the parcel', () => {
  const berth: Berth = {
    harbor: 0,
    name: 'West Harbor',
    x: 120,
    z: -40,
    y: 0.2,
    rotationY: 0.4,
    length: 42,
    height: 0.7,
    thickness: 8.5,
  }

  it('accepts a hull lying on either side', () => {
    expect(besidePackage(berth, stopped(alongsidePose(berth, 1)))).toBe(true)
    expect(besidePackage(berth, stopped(alongsidePose(berth, -1)))).toBe(true)
  })

  it('accepts a bow laid against the parcel', () => {
    expect(besidePackage(berth, bowOn(berth, 1))).toBe(true)
    expect(besidePackage(berth, bowOn(berth, -1))).toBe(true)
  })

  it('rejects way on, the wrong end of the finger, and open water', () => {
    expect(besidePackage(berth, stopped(alongsidePose(berth, 1), 1.2))).toBe(false)
    const root = dockPoint(berth, -berth.length / 2 + 2, berth.thickness / 2 + 2.6)
    expect(besidePackage(berth, stopped({ x: root.x, z: root.z, yaw: berth.rotationY + Math.PI / 2 }))).toBe(false)
    expect(besidePackage(berth, stopped({ x: berth.x + 80, z: berth.z, yaw: 0 }))).toBe(false)
  })

  it('waits until the engines are idle and the sails are furled', () => {
    const pose = stopped(alongsidePose(berth, 1))
    expect(besidePackage(berth, { ...pose, engines: true })).toBe(false)
    expect(besidePackage(berth, { ...pose, sails: true })).toBe(false)
    expect(besidePackage(berth, pose)).toBe(true)
  })
})

describe('reachable slips', () => {
  const berth = fingerBerths(CHART)[0]!
  const water = { isLand: () => false, heightAt: () => -6 }

  it('keeps a finger lying in open water', () => {
    expect(berthReachable(berth, water)).toBe(true)
  })

  it('drops a finger the shore covers or a bank rises through', () => {
    expect(berthReachable(berth, { isLand: () => true, heightAt: () => -6 })).toBe(false)
    expect(berthReachable(berth, { isLand: () => false, heightAt: () => 1.4 })).toBe(false)
  })

  it('needs one open side, and ignores a bank on the other', () => {
    const face = berth.thickness / 2
    const high = (x: number, z: number) => Math.abs(acrossOf(berth, x, z)) > face + 1
    expect(berthReachable(berth, { isLand: () => false, heightAt: (x, z) => (high(x, z) ? 2 : -6) })).toBe(false)
    expect(berthReachable(berth, {
      isLand: (x, z) => acrossOf(berth, x, z) > face + 1,
      heightAt: () => -6,
    })).toBe(true)
  })

  it('keeps a quay on the beach when the boat can still come alongside', () => {
    const quay = linkspanBerths(CHART).find((item) => item.harbor === 0)!
    const beach = {
      isLand: (x: number, z: number) => acrossOf(quay, x, z) > -quay.thickness / 2,
      heightAt: () => -6,
    }
    expect(berthReachable(quay, beach)).toBe(false)
    expect(berthReachable(quay, beach, 'quay')).toBe(true)
    expect(berthReachable(quay, { isLand: () => true, heightAt: () => -6 }, 'quay')).toBe(false)
  })
})

describe('challenge run', () => {
  beforeEach(() => {
    resetChallenge()
    bindChallengeChart(CHART)
  })

  it('formats the clock', () => {
    expect(formatDuration(0)).toBe('0 seconds')
    expect(formatDuration(1000)).toBe('1 second')
    expect(formatDuration(90_000)).toBe('1 minute 30 seconds')
    expect(formatDuration(3_723_000)).toBe('1 hour 2 minutes 3 seconds')
  })

  it('moves the parcel from one harbour to the other once the hull stops', () => {
    expect(startChallenge(5_000, () => 0, WEST)).toBe(true)
    const pickup = getChallenge()
    expect(pickup.phase).toBe('pickup')
    expect(pickup.kind).toBe('sail')
    expect(pickup.target?.harbor).toBe(0)
    expect(pickup.cargo).toBe('dock')
    expect(pickup.dockCargo).not.toBeNull()

    const pose = stopped(alongsidePose(pickup.target!, 1))
    stepChallenge(pose, 0.1, 5_100)
    expect(getChallenge().phase).toBe('pickup')
    for (let i = 0; i < 12; i++) stepChallenge(pose, 0.1, 5_200 + i * 100)
    const carry = getChallenge()
    expect(carry.phase).toBe('carry')
    expect(carry.target?.harbor).toBe(1)
    expect(carry.cargo).toBe('deck')
    expect(carry.dockCargo).toBeNull()

    const drop = stopped(alongsidePose(carry.target!, -1))
    stepChallenge({ ...drop, speed: 2 }, 1, 8_000)
    expect(getChallenge().phase).toBe('carry')
    for (let i = 0; i < 12; i++) stepChallenge(drop, 0.1, 9_000)
    const done = getChallenge()
    expect(done.phase).toBe('done')
    expect(done.cargo).toBe('dock')
    expect(done.finishedAt).toBe(9_000)
    expect(done.finishedAt! - done.startedAt).toBe(4_000)
    expect(formatDuration(done.finishedAt! - done.startedAt)).toBe('4 seconds')

    dismissChallenge()
    expect(getChallenge().phase).toBe('idle')
    expect(getChallenge().target).toBeNull()
  })

  it('picks the nearest parcel dock regardless of the random draw', () => {
    for (const berth of fingerBerths(CHART)) {
      const at = alongsidePose(berth)
      expect(startChallenge(0, () => 0.9, at, 'sail')).toBe(true)
      expect(getChallenge().target).toEqual(berth)
    }
  })

  it.each([
    [0, 1, 2],
    [1, 0, 2],
    [2, 0, 1],
  ])('splits sail deliveries from harbour %i evenly between the other harbours', (from, first, second) => {
    for (const roll of [0, 0.499999, 0.5, 0.999999]) {
      const draws = [roll, 0.25]
      expect(startChallenge(0, () => draws.shift()!, CHART.harbors[from], 'sail')).toBe(true)
      expect(getChallenge().target?.harbor).toBe(from)
      const pose = stopped(alongsidePose(getChallenge().target!))
      for (let i = 0; i < 12; i++) stepChallenge(pose, 0.1, 1_000)
      expect(getChallenge().phase).toBe('carry')
      expect(getChallenge().target?.harbor).toBe(roll < 0.5 ? first : second)
    }
  })

  it('can deliver from the nearest harbour to Island Harbor', () => {
    const berths = fingerBerths(CHART)
    expect(nearestHarbor(berths, WEST.x, WEST.z, CHART.harbors)).toBe(0)
    expect(nearestHarbor(berths, EAST.x, EAST.z, CHART.harbors)).toBe(1)
    expect(nearestHarbor(berths, 0, 0)).toBe(2)

    startChallenge(0, () => 0.9, EAST)
    expect(getChallenge().target?.harbor).toBe(1)
    const pose = stopped(alongsidePose(getChallenge().target!, 1))
    for (let i = 0; i < 12; i++) stepChallenge(pose, 0.1, 1_000)
    expect(getChallenge().phase).toBe('carry')
    expect(getChallenge().target?.name).toBe('Island Harbor')
  })

  it('starts the transfer dwell only after the sloop takes lines', () => {
    startChallenge(0, () => 0, WEST)
    const pose = stopped(alongsidePose(getChallenge().target!))
    for (let i = 0; i < 35; i++) stepChallenge({ ...pose, moored: false }, 0.1, i * 100)
    for (let i = 0; i < 4; i++) stepChallenge(pose, 0.1, 3500 + i * 100)
    expect(getChallenge().phase).toBe('pickup')
    stepChallenge(pose, 0.1, 3900)
    expect(getChallenge().phase).toBe('carry')
  })

  it('holds the parcel while the screws are in gear or a sail is set', () => {
    startChallenge(0, () => 0, WEST)
    const pose = stopped(alongsidePose(getChallenge().target!, 1))
    for (let i = 0; i < 12; i++) stepChallenge({ ...pose, engines: true }, 0.1, 1_000)
    expect(getChallenge().phase).toBe('pickup')
    for (let i = 0; i < 12; i++) stepChallenge({ ...pose, sails: true }, 0.1, 2_000)
    expect(getChallenge().phase).toBe('pickup')
  })

  it('leaves a buried harbour out of the draw', () => {
    bindChallengeChart({ ...CHART, isLand: () => true, heightAt: () => 2 })
    expect(startChallenge(0, () => 0, WEST)).toBe(false)
    expect(getChallenge().phase).toBe('idle')
  })

  it('does nothing before the chart is bound', () => {
    bindChallengeChart(null)
    expect(startChallenge(0, () => 0, WEST)).toBe(false)
    expect(getChallenge().phase).toBe('idle')
  })
})

describe('ferry linkspans', () => {
  const berths = linkspanBerths(CHART)

  function bowIn(berth: Berth): BoatSample {
    const bow = FERRY_LOA / 2 - 1.2
    const across = berth.thickness / 2 + 1
    const p = dockPoint(berth, packageAlong(berth), across + bow)
    return stopped({ x: p.x, z: p.z, yaw: berth.rotationY + Math.PI })
  }

  it('has a landing in each harbour', () => {
    expect(berths.filter((berth) => berth.harbor === 0).length).toBeGreaterThanOrEqual(3)
    expect(berths.filter((berth) => berth.harbor === 1).length).toBeGreaterThanOrEqual(3)
    expect(berths.filter((berth) => berth.harbor === 2).length).toBeGreaterThanOrEqual(2)
  })

  it('requires lines, a stopped bow against the linkspan and no thrust', () => {
    const berth = berths[0]!
    const pose = bowIn(berth)
    expect(besidePackage(berth, { ...pose, moored: false }, 'ferry')).toBe(false)
    expect(besidePackage(berth, pose, 'ferry')).toBe(true)
    expect(besidePackage(berth, { ...pose, speed: 0.23 }, 'ferry')).toBe(false)
    expect(besidePackage(berth, { ...pose, engines: true }, 'ferry')).toBe(false)
  })

  it('picks a random linkspan in the nearer harbour when the quay is on the beach', () => {
    resetChallenge()
    const west = linkspanBerths(CHART).filter((berth) => berth.harbor === 0)
    bindChallengeChart({
      ...CHART,
      isLand: (x, z) => west.some((berth) => {
        const { along, across } = frameOf(berth, x, z)
        return Math.abs(along) <= berth.length / 2 + 2 && across > -berth.thickness / 2
      }),
      heightAt: () => -6,
    })
    const chosen = new Set<string>()
    for (const roll of [0, 0.17, 0.5, 0.83]) {
      resetChallenge()
      expect(startChallenge(0, () => roll, WEST, 'ferry')).toBe(true)
      const target = getChallenge().target
      expect(target?.harbor).toBe(0)
      expect(target?.name).toBe('West Harbor')
      chosen.add(`${target?.x.toFixed(1)},${target?.z.toFixed(1)}`)
    }
    expect(chosen.size).toBeGreaterThan(1)
    resetChallenge()
    expect(startChallenge(0, () => 0.4, EAST, 'ferry')).toBe(true)
    expect(getChallenge().target?.harbor).toBe(1)
    expect(getChallenge().target?.name).toBe('East Harbor')
    resetChallenge()
  })

  it('does not send the ferry across the lake when the nearer quays are closed', () => {
    resetChallenge()
    const west = linkspanBerths(CHART).filter((berth) => berth.harbor === 0)
    bindChallengeChart({
      ...CHART,
      isLand: (x, z) => west.some((berth) => Math.hypot(x - berth.x, z - berth.z) < 40),
      heightAt: () => -6,
    })
    expect(startChallenge(0, () => 0, WEST, 'ferry')).toBe(false)
    expect(getChallenge().phase).toBe('idle')
    resetChallenge()
    bindChallengeChart(CHART)
  })

  it('can pick up cars on the island and deliver them to the mainland', () => {
    resetChallenge()
    bindChallengeChart(CHART)
    expect(startChallenge(0, () => 0.5, CHART.harbors[2], 'ferry')).toBe(true)
    expect(getChallenge().target?.name).toBe('Island Harbor')
    const pose = bowIn(getChallenge().target!)
    for (let i = 0; i < 12; i++) stepChallenge(pose, 0.1, 1_000)
    expect(getChallenge()).toMatchObject({ phase: 'carry', target: { name: 'East Harbor' } })
    resetChallenge()
  })

  it('carries the cars from one harbour to the other', () => {
    resetChallenge()
    bindChallengeChart(CHART)
    expect(startChallenge(1_000, () => 0, WEST, 'ferry')).toBe(true)
    expect(getChallenge().kind).toBe('ferry')
    expect(getChallenge().target?.harbor).toBe(0)
    const pose = bowIn(getChallenge().target!)
    for (let i = 0; i < 12; i++) stepChallenge(pose, 0.1, 2_000)
    expect(getChallenge().phase).toBe('carry')
    expect(getChallenge().cargo).toBe('deck')
    expect(getChallenge().target?.harbor).toBe(1)
    resetChallenge()
  })
})

describe('aft deck', () => {
  it('is behind the cockpit and short of the transom', () => {
    expect(CARGO_DECK.z).toBeLessThan(-3.6)
    expect(CARGO_DECK.z).toBeGreaterThan(-5.8)
    expect(CARGO_DECK.y).toBeGreaterThan(0.8)
    expect(CARGO_DECK.y).toBeLessThan(2)
    expect(CARGO_DECK.x).toBe(0)
  })
})

describe('Eclipse challenges', () => {
  const lake = { ...CHART, heightAt: () => -35 }
  const docks = dockBoxes(CHART as MapData)
  const piers = docks.filter(d => d.yachtPier === 'berth')

  function sample(): YachtSample {
    return { ship: WEST, dock: null, cradle: 'aboard', tender: { x: 0, z: 0 }, landed: false }
  }

  beforeEach(() => {
    resetChallenge()
    bindChallengeChart(lake)
  })

  it('excludes deep water cut off by land or shoals', () => {
    for (const height of [10, -4]) {
      const sites = diveSites({ ...lake, heightAt: x => Math.abs(x) < 100 ? height : -35 })
      expect(sites.length).toBeGreaterThan(0)
      expect(sites.every(p => p.x < -100)).toBe(true)
    }
  })

  it('does not start a dive on a chart without deep water', () => {
    bindChallengeChart({ ...lake, heightAt: () => -7 })
    expect(startChallenge(0, () => 0, WEST, 'eclipse')).toBe(false)
    expect(getChallenge().phase).toBe('idle')
  })

  it.each([[0, 'treasure'], [0.3, 'cable'], [0.6, 'survey']] as const)(
    'roll %s requires an on-site launch and lakebed landing for %s', (roll, mission) => {
      expect(startChallenge(100, () => roll, WEST, 'eclipse')).toBe(true)
      expect(getChallenge()).toMatchObject({
        phase: 'approach', yacht: { mission }, target: null, cargo: 'none', dockCargo: null,
      })
      const site = getChallenge().yacht!.site!
      const frame = sample()
      frame.tender = { ...site }
      frame.landed = true
      // Landing after a remote launch cannot skip the yacht leg.
      stepYachtChallenge({ ...frame, cradle: 'away' })
      expect(getChallenge().phase).toBe('recall')
      stepYachtChallenge(frame)
      expect(getChallenge().phase).toBe('approach')
      frame.ship = { ...site, x: site.x + LAUNCH_RADIUS - 1 }
      stepYachtChallenge(frame)
      expect(getChallenge().phase).toBe('launch')
      stepYachtChallenge({ ...frame, cradle: 'launching' })
      expect(getChallenge().finishedAt).toBeNull()

      frame.cradle = 'away'
      stepYachtChallenge({ ...frame, landed: false })
      expect(getChallenge().phase).toBe('dive')
      frame.tender.x += LANDING_RADIUS + 1
      stepYachtChallenge(frame)
      expect(getChallenge().phase).toBe('dive')
      frame.tender.x -= 2
      stepYachtChallenge(frame, 5000)
      stepYachtChallenge(frame, 7000)
      expect(getChallenge()).toMatchObject({ phase: 'done', startedAt: 100, finishedAt: 5000, cargo: 'none' })
      dismissChallenge()
      expect(getChallenge().yacht).toBeNull()
    },
  )

  it.each([[0, 1, 0.9], [1, 0, 0.9], [2, 0, 0.1], [0, 2, 0.1]])('visits yacht pier %i then %i', (first, second, roll) => {
    const frame = sample()
    const near = piers[first], other = piers[second]
    const rolls = [0.9, roll]
    startChallenge(0, () => rolls.shift()!, near, 'eclipse')
    expect(getChallenge()).toMatchObject({ phase: 'departure', target: { x: near.x }, cargo: 'none' })
    for (const dock of [null, other, docks.find(d => d.yachtPier === 'access')!]) {
      stepYachtChallenge({ ...frame, dock })
    }
    stepYachtChallenge({ ...frame, dock: near, cradle: 'away' })
    expect(getChallenge().phase).toBe('departure')
    stepYachtChallenge({ ...frame, dock: near })
    stepYachtChallenge({ ...frame, dock: near })
    expect(getChallenge()).toMatchObject({ phase: 'arrival', target: { x: other.x }, cargo: 'none' })
    stepYachtChallenge({ ...frame, dock: other }, 9000)
    expect(getChallenge()).toMatchObject({ phase: 'done', finishedAt: 9000, dockCargo: null })
  })

  it('keeps a run through helm changes and refuses a new one from Triton', () => {
    startChallenge(0, () => 0, WEST, 'eclipse')
    const original = getChallenge()
    expect(startChallenge(5, () => 0.9, EAST, 'triton')).toBe(false)
    expect(getChallenge()).toBe(original)
    resetChallenge()
    bindChallengeChart(null)
    expect(startChallenge(5, () => 0, EAST, 'eclipse')).toBe(false)
  })
})

describe('motorboat challenges', () => {
  beforeEach(() => {
    resetChallenge()
    bindChallengeChart(CHART)
  })

  function alongside(side: number): BoatSample {
    const { ship, target } = getChallenge().pilot!
    const offset = target === 'ferry' ? 8 : 15
    return { ...ship, x: ship.x + side * Math.cos(ship.yaw) * offset, engines: true, sails: false, moored: false }
  }

  it('keeps both legs of the package run for the first third of the draw', () => {
    startChallenge(0, () => 0.333, WEST, 'motor')
    expect(getChallenge()).toMatchObject({ phase: 'pickup', cargo: 'dock', pilot: null })
    for (const phase of ['carry', 'done']) {
      const pose = stopped(alongsidePose(getChallenge().target!))
      for (let i = 0; i < 6; i++) stepChallenge(pose, 0.1)
      expect(getChallenge().phase).toBe(phase)
    }
  })

  it.each([
    [1 / 3, 'eclipse', WEST, 'West Harbor', 1],
    [0.666, 'eclipse', EAST, 'East Harbor', -1],
    [2 / 3, 'ferry', WEST, 'West Harbor', -1],
    [0.999, 'ferry', EAST, 'East Harbor', 1],
  ] as const)(
    'draw %f transfers to %s near %o at %s on side %i after three continuous seconds', (draw, target, at, name, side) => {
      startChallenge(0, () => draw, at, 'motor')
      expect(getChallenge().pilot?.target).toBe(target)
      expect(getChallenge()).toMatchObject({ phase: 'transfer', harborName: name, cargo: 'none', target: null })
      const pilot = getChallenge().pilot!
      const start = pilot.ship.z
      for (let i = 0; i < 29; i++) stepChallenge(alongside(side), 0.1)
      expect(getChallenge().phase).toBe('transfer')
      expect(pilot.side).toBe(side)
      expect(Math.abs(pilot.ship.z - start)).toBeGreaterThan(7)
      stepChallenge(alongside(side), 0.1, 3000)
      expect(getChallenge()).toMatchObject({ phase: 'done', finishedAt: 3000 })
      stepChallenge(alongside(side), 0.1, 4000)
      expect(getChallenge().finishedAt).toBe(3000)
      dismissChallenge()
      expect(getChallenge().pilot).toBeNull()
    },
  )

  it('resets on loss of station, heading, speed or side and caps long frames', () => {
    startChallenge(0, () => 0.8, EAST, 'motor')
    const pilot = getChallenge().pilot!
    for (const change of [{ speed: 0 }, { moored: true }, { speed: 5 }, { sway: 2 }, { yaw: Math.PI },
      { x: pilot.ship.x + 19 }, { z: pilot.ship.z + 40 }]) {
      stepChallenge(alongside(1), 5)
      expect(pilot.held).toBeCloseTo(0.1)
      stepChallenge({ ...alongside(1), ...change }, 0.1)
      expect(pilot.held).toBe(0)
    }
    for (let i = 0; i < 29; i++) stepChallenge(alongside(1), 0.1)
    stepChallenge(alongside(-1), 0.1)
    expect(pilot.held).toBeCloseTo(0.1)
    expect(getChallenge().phase).toBe('transfer')
  })

  it.each([0.5, 0.9])('ends the opportunity when the ship docks during a hold (draw %f)', draw => {
    startChallenge(0, () => draw, EAST, 'motor')
    const pilot = getChallenge().pilot!
    const waiting = stopped({ ...EAST, yaw: 0 })
    for (let i = 0; i < 5000 && pilot.remaining > 0.05; i++) stepChallenge(waiting, 0.1)
    for (let i = 0; i < 40; i++) stepChallenge(alongside(1), 0.1)
    expect(getChallenge().phase).toBe('missed')
    expect(pilot.ship).toMatchObject({ ...pilot.destination, speed: 0 })
    expect(pilot.held).toBe(0)
    startChallenge(0, () => 0, WEST, 'motor')
    expect(getChallenge().pilot).toBeNull()
  })
})
