import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { MapData, type MapTextures } from '../../map/mapData'
import { createPilotRun, PLATFORM_FACE, stepPilotRun } from '../pilotChallenge'
import { supriyaShape } from './expeditionGeometry'
import { QUALITY_PRESETS } from '../quality'
import { berthsFor, chartToWorld, dockBoxes, fingerBerths } from '../harborLayout'
import { blocked, colliderWorld, hullOverlap, hullPenetration } from './collision'
import { dockingTimer, haulAlongside } from './docking'
import { dockContact } from './dockContact'
import { stepMotion } from './dynamics'
import { stepFerry } from './ferryDynamics'
import { createOutboard, stepMotor } from './motorDynamics'
import { bridgeOrders, diveOrders, stepEclipse, stepTriton, subState } from './expeditionDynamics'
import { integrate, type Pose } from './physics'
import { hullShape } from './shapes'
import { MOTOR_BEAM, type VesselKind } from './vessel'
import { FERRY_HALF_BEAM } from './ferryGeometry'

function decodeHeightmap(path: string) {
  const data = readFileSync(path)
  let pos = 8
  let width = 0
  let height = 0
  const idat: Buffer[] = []
  while (pos < data.length) {
    const len = data.readUInt32BE(pos)
    const type = data.toString('ascii', pos + 4, pos + 8)
    const chunk = data.subarray(pos + 8, pos + 8 + len)
    pos += 12 + len
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0)
      height = chunk.readUInt32BE(4)
    } else if (type === 'IDAT') idat.push(chunk)
  }
  const raw = inflateSync(Buffer.concat(idat))
  const bpp = 3
  const stride = width * bpp
  const pixels = Buffer.alloc(height * stride)
  let i = 0
  const prev = Buffer.alloc(stride)
  const row = Buffer.alloc(stride)
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c
    const pa = Math.abs(p - a)
    const pb = Math.abs(p - b)
    const pc = Math.abs(p - c)
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
  }
  for (let y = 0; y < height; y++) {
    const filter = raw[i++]
    raw.copy(row, 0, i, i + stride)
    i += stride
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? row[x - bpp] : 0
      const up = prev[x]
      const ul = x >= bpp ? prev[x - bpp] : 0
      if (filter === 1) row[x] = (row[x] + left) & 255
      else if (filter === 2) row[x] = (row[x] + up) & 255
      else if (filter === 3) row[x] = (row[x] + ((left + up) >> 1)) & 255
      else if (filter === 4) row[x] = (row[x] + paeth(left, up, ul)) & 255
    }
    row.copy(pixels, y * stride)
    row.copy(prev)
  }
  const heights = new Float32Array(width * height)
  const classes = new Uint8Array(width * height)
  for (let n = 0; n < heights.length; n++) {
    const v = (pixels[n * 3] << 8) | pixels[n * 3 + 1]
    heights[n] = -64 + (v / 65535) * 464
    classes[n] = pixels[n * 3 + 2]
  }
  return { heights, classes }
}

const image = decodeHeightmap(fileURLToPath(new URL('../../../public/map/heightmap.png', import.meta.url)))
const map = new MapData(
  JSON.parse(readFileSync(new URL('../../../public/map/mapdata.json', import.meta.url), 'utf8')),
  image.heights, image.classes,
  JSON.parse(readFileSync(new URL('../../../public/map/trees.json', import.meta.url), 'utf8')),
  {} as MapTextures,
)
const preset = QUALITY_PRESETS.low

function worldFor(kind: VesselKind) {
  return colliderWorld(map, preset.terrainSegments, preset.treeFraction, hullShape(kind))
}

function ends(pose: Pose, half: number) {
  return {
    bow: { x: pose.x + half * Math.sin(pose.yaw), z: pose.z + half * Math.cos(pose.yaw) },
    stern: { x: pose.x - half * Math.sin(pose.yaw), z: pose.z - half * Math.cos(pose.yaw) },
  }
}

function shift(a: { x: number; z: number }, b: { x: number; z: number }) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

/** Last clear pose walking toward a dock. */
function approach(
  hit: (x: number, z: number, yaw: number) => boolean,
  x: number, z: number, yaw: number, dx: number, dz: number,
) {
  if (hit(x, z, yaw)) return null
  for (let i = 0; i < 8000; i++) {
    const nx = x + dx * 0.02
    const nz = z + dz * 0.02
    if (hit(nx, nz, yaw)) return { x, z, yaw }
    x = nx
    z = nz
  }
  return null
}

describe('a hull already in the bottom', () => {
  const hit = (x: number) => x < 0
  const embed = (x: number) => ({ ground: Math.max(0, -x), prop: false })

  it('pushes a bury back to open water when the clear pose is farther than 20 m', () => {
    const pose: Pose = { x: -40, z: 0, yaw: 0, speed: 0, sway: 0, yawRate: 0 }
    for (let i = 0; i < 16; i++) {
      integrate(pose, 0.05, x => hit(x), () => {}, x => embed(x))
    }
    expect(pose.x).toBeGreaterThanOrEqual(0)
    expect(hit(pose.x)).toBe(false)
  })

  it('lets a deeper bury motor toward shallower ground when open water is out of reach', () => {
    const pose: Pose = { x: -200, z: 0, yaw: 0, speed: 0, sway: 0, yawRate: 0 }
    for (let i = 0; i < 10; i++) {
      integrate(pose, 0.05, x => hit(x), p => { p.x += 0.4 }, x => embed(x))
    }
    expect(pose.x).toBeGreaterThan(-198)
  })

  it('still refuses a move that drives a deep bury farther in', () => {
    const pose: Pose = { x: -200, z: 0, yaw: 0, speed: 1, sway: 0, yawRate: 0.2 }
    integrate(pose, 0.05, x => hit(x), p => { p.x -= 0.4 }, x => embed(x))
    expect(pose.x).toBe(-200)
    expect(pose.speed).toBe(0)
    expect(pose.yawRate).toBe(0)
  })
})

describe('contact on the shipped chart', () => {
  it.each([
    { name: 'Supriya', ship: supriyaShape, face: PLATFORM_FACE },
    { name: 'ferry', ship: hullShape('ferry'), face: FERRY_HALF_BEAM },
  ])('clears a small overlap alongside $name without searching the length of the ship', ({ ship, face }) => {
    const motor = hullShape('motor')
    const contact = face + MOTOR_BEAM / 2
    for (const side of [-1, 1]) {
      const pose: Pose = { x: side * (contact - 0.05), z: 0, yaw: 0, speed: 2.5, sway: 0, yawRate: 0 }
      let probes = 0
      integrate(pose, 1 / 30, (x, z, yaw) => {
        probes++
        return hullPenetration(motor, x, z, yaw, 0, 0, 0, 0, 0, 0.001, ship) > 0
      }, () => {})
      expect(pose.x * side).toBeCloseTo(contact + 0.07, 2)
      expect(pose.z).toBeCloseTo(0)
      expect(probes).toBeLessThan(100)
    }
  })

  it.each(['eclipse', 'ferry'] as const)('keeps the pilot target %s clear on both approaches', target => {
    const shape = target === 'ferry' ? hullShape(target) : supriyaShape
    const world = colliderWorld(map, preset.terrainSegments, preset.treeFraction, shape)
    for (const at of map.harbors) {
      const run = createPilotRun(map, at, target)
      const boat = { ...run.ship, speed: 0, engines: false, sails: false, moored: true }
      for (let i = 0; i < 4100; i++) {
        const { x, z, yaw } = run.ship
        if (i % 10 === 0 || !run.remaining) {
          expect(blocked(world, x, z, yaw, 0), `${run.harborName} at ${x}, ${z}`).toBe(false)
        }
        if (!run.remaining) break
        stepPilotRun(run, boat, 0.1)
      }
      expect(run.remaining).toBe(0)
    }
  })

  it('frees an Eclipse whose bow or stern is on the bottom beside the west yacht pier', () => {
    const world = worldFor('eclipse')
    const yaw = 18 * Math.PI / 180
    const pose: Pose = { x: -2836.3, z: -1276.1, yaw, speed: 0, sway: 0, yawRate: 0 }
    expect(blocked(world, pose.x, pose.z, pose.yaw, 0)).toBe(true)
    expect(hullOverlap(world, pose.x, pose.z, pose.yaw, 0).ground).toBeGreaterThan(0.22)
    const hit = (x: number, z: number, y: number) => blocked(world, x, z, y, 0)
    for (let i = 0; i < 24; i++) {
      integrate(pose, 0.05, hit, () => {}, (x, z, y) => hullOverlap(world, x, z, y, 0))
    }
    expect(blocked(world, pose.x, pose.z, pose.yaw, 0)).toBe(false)
  })

  it('frees a motorboat buried on the same shore', () => {
    const world = worldFor('motor')
    const pose: Pose = { x: -2950, z: -1358, yaw: 0, speed: 0, sway: 0, yawRate: 0 }
    expect(blocked(world, pose.x, pose.z, pose.yaw, 0)).toBe(true)
    const motor = createOutboard()
    const hit = (x: number, z: number, y: number) => blocked(world, x, z, y, 0)
    for (let i = 0; i < 40; i++) {
      integrate(pose, 0.05, hit, (p, dt) => stepMotor(p, motor, -0.8, 0, dt), (x, z, y) => hullOverlap(world, x, z, y, 0))
    }
    expect(Math.hypot(pose.x + 2950, pose.z + 1358)).toBeGreaterThan(1)
    expect(blocked(world, pose.x, pose.z, pose.yaw, 0)).toBe(false)
  })

  it.each([
    { end: 'bow', yaw: -Math.PI / 2, speed: 0.6, sway: 0 },
    { end: 'stern', yaw: Math.PI / 2, speed: -2, sway: 0 },
    { end: 'beam', yaw: 0, speed: 0, sway: -0.45 },
  ])('matches ten seconds of free coasting after Eclipse hits the pier with its $end', ({ yaw, speed, sway }) => {
    const world = worldFor('eclipse')
    const pier = dockBoxes(map).find(d => d.yachtPier === 'berth' && d.x < 0)!
    const hit = (x: number, z: number, angle: number) => blocked(world, x, z, angle, 0)
    const face = pier.x + pier.thickness / 2
    const start = approach(hit, face + (sway ? 14 : 84), pier.z, yaw, -1, 0)!
    expect(start).not.toBeNull()
    const boat = { ...start, speed, sway, yawRate: 0 }
    const free = { ...boat }
    const dock = dockContact('eclipse', world, () => 0)
    const idle = bridgeOrders()
    const coast = (p: Pose, dt: number) => stepEclipse(p, idle, idle, dt)
    const dt = 0.05
    // The first step crosses the remaining gap of at most 2 cm.
    integrate(boat, dt, hit, coast, undefined, dock)
    coast(free, dt)
    const impactX = boat.x, freeX = free.x
    for (let i = 0; i < 10 / dt; i++) {
      const before = boat.x
      integrate(boat, dt, hit, coast, undefined, dock)
      coast(free, dt)
      expect(boat.x).toBeGreaterThan(before)
    }
    expect(boat.x - impactX).toBeCloseTo(freeX - free.x, 2)
    expect(boat.yaw).toBeCloseTo(yaw, 5)
  })

  it('pulls Eclipse all the way alongside both T-heads without fouling the pier', () => {
    const world = worldFor('eclipse')
    const docks = dockBoxes(map)
    const hit = (x: number, z: number, yaw: number) => blocked(world, x, z, yaw, 0)
    for (const slip of berthsFor('eclipse')) {
      const boat = { ...chartToWorld(map, slip.px, slip.py), yaw: slip.yaw, speed: 0, sway: 0, yawRate: 0 }
      const tick = dockingTimer('eclipse')
      tick(0, docks, boat, false, false)
      const status = tick(4, docks, boat, false, false)
      if (status?.state !== 'moored') throw new Error('Expected Eclipse to be tied up')
      const pier = status.dock
      const contact = dockContact('eclipse', world, () => 0)
      for (let i = 0; i < 30; i++) {
        integrate(boat, 0.05, hit, (p, dt) => haulAlongside(p, pier, dt), undefined, contact)
        expect(hit(boat.x, boat.z, boat.yaw)).toBe(false)
      }
      expect(Math.abs(boat.x - pier.x) - pier.thickness / 2).toBeCloseTo(11.24)
    }
  })

  it('lets Eclipse settle against the pier at a centimetre per second', () => {
    const world = worldFor('eclipse')
    const slip = berthsFor('eclipse')[0]
    const { x, z } = chartToWorld(map, slip.px, slip.py)
    const hit = (x: number, z: number, yaw: number) => blocked(world, x, z, yaw, 0)
    const start = approach(hit, x, z, slip.yaw, -1, 0)!
    const boat = { ...start, speed: 0.1, sway: -0.01, yawRate: 0 }
    const dock = dockContact('eclipse', world, () => 0)
    const idle = bridgeOrders()
    for (let i = 0; i < 3 / 0.05; i++) {
      integrate(boat, 0.05, hit, (p, dt) => stepEclipse(p, idle, idle, dt), undefined, dock)
    }
    expect(boat.sway).toBeCloseTo(0, 5)
    expect(boat.speed).toBeGreaterThan(0.09)
    expect(hit(boat.x, boat.z, boat.yaw)).toBe(false)
  })

  it('lets the Eclipse stern swing when the bow is against the yacht pier', () => {
    const world = worldFor('eclipse')
    const pier = dockBoxes(map).find(d => d.yachtPier === 'berth' && d.x < 0)!
    const yaw = -Math.PI / 2
    const hit = (x: number, z: number, y: number) => blocked(world, x, z, y, 0)
    const contact = approach(hit, pier.x + pier.thickness / 2 + 110, pier.z, yaw, -1, 0)
    expect(contact).not.toBeNull()
    const pose: Pose = { ...contact!, speed: 0, sway: 0, yawRate: 0 }
    const start = ends(pose, 81.25)
    const drive = bridgeOrders()
    const order = { ...bridgeOrders(), bow: 1 }
    for (let i = 0; i < 15 / 0.05; i++) {
      integrate(pose, 0.05, hit, (p, dt) => stepEclipse(p, drive, order, dt), (x, z, y) => hullOverlap(world, x, z, y, 0))
    }
    const now = ends(pose, 81.25)
    expect(Math.abs(pose.yaw - yaw)).toBeGreaterThan(0.015)
    expect(shift(now.stern, start.stern)).toBeGreaterThan(0.6)
  })

  it('swings the Eclipse stern when a grounded bow cannot yaw about the centre', () => {
    const world = worldFor('eclipse')
    const yaw = 18 * Math.PI / 180
    const pose: Pose = { x: -2891.3, z: -1408.1, yaw, speed: 0, sway: 0, yawRate: 0 }
    expect(hullOverlap(world, pose.x, pose.z, pose.yaw, 0).ground).toBeGreaterThan(0)
    expect(hullOverlap(world, pose.x, pose.z, pose.yaw, 0).ground).toBeLessThan(0.22)
    // This turn walks the grounded bow up the bank if the hull pivots about its centre.
    expect(blocked(world, pose.x, pose.z, pose.yaw - 0.02, 0)).toBe(true)
    const start = ends(pose, 81.25)
    const hit = (x: number, z: number, y: number) => blocked(world, x, z, y, 0)
    for (let i = 0; i < 6 / 0.05; i++) {
      integrate(pose, 0.05, hit, (p, dt) => { p.yawRate = -0.03; p.yaw -= 0.03 * dt }, (x, z, y) => hullOverlap(world, x, z, y, 0))
    }
    const now = ends(pose, 81.25)
    expect(pose.yaw).toBeLessThan(yaw - 0.05)
    expect(shift(now.stern, start.stern)).toBeGreaterThan(4)
    expect(shift(now.bow, start.bow)).toBeLessThan(1)
  })

  it('lets a motorboat swing off a shoal when the helm would otherwise dig in', () => {
    const world = worldFor('motor')
    const pose: Pose = { x: -2908, z: -1354, yaw: 0, speed: 0, sway: 0, yawRate: 0 }
    const overlap = hullOverlap(world, pose.x, pose.z, pose.yaw, 0)
    expect(overlap.ground).toBeGreaterThan(0)
    expect(overlap.ground).toBeLessThan(0.22)
    expect(overlap.prop).toBe(false)
    const motor = createOutboard()
    const hit = (x: number, z: number, y: number) => blocked(world, x, z, y, 0)
    for (let i = 0; i < 6 / 0.05; i++) {
      integrate(pose, 0.05, hit, (p, dt) => stepMotor(p, motor, 0.4, 1, dt), (x, z, y) => hullOverlap(world, x, z, y, 0))
    }
    expect(Math.abs(pose.yaw)).toBeGreaterThan(0.2)
    expect(blocked(world, pose.x, pose.z, pose.yaw, 0)).toBe(false)
  })

  it('swings the Eclipse stern while the bow stays on the mole', () => {
    const world = worldFor('eclipse')
    const mole = dockBoxes(map).find(d => d.kind === 'mole' && Math.abs(d.x + 2912.5) < 2)!
    const hit = (x: number, z: number, y: number) => blocked(world, x, z, y, 0)
    const contact = approach(hit, mole.x, mole.z - 140, 0, 0, 1)
    expect(contact).not.toBeNull()
    expect(hit(contact!.x, contact!.z, contact!.yaw + 0.01)).toBe(true)
    const pose: Pose = { ...contact!, speed: 0, sway: 0, yawRate: 0 }
    const start = ends(pose, 81.25)
    for (let i = 0; i < 4 / 0.05; i++) {
      integrate(pose, 0.05, hit, (p, dt) => { p.yawRate = 0.04; p.yaw += 0.04 * dt }, (x, z, y) => hullOverlap(world, x, z, y, 0))
    }
    const now = ends(pose, 81.25)
    expect(pose.yaw).toBeGreaterThan(0.08)
    expect(shift(now.stern, start.stern)).toBeGreaterThan(shift(now.bow, start.bow) + 2)
    expect(hit(pose.x, pose.z, pose.yaw)).toBe(false)
  })

  it.each(['sail', 'ferry', 'eclipse', 'triton'] as const)('lets %s glide along a dock on first contact', kind => {
    const world = worldFor(kind)
    const slip = berthsFor(kind === 'triton' ? 'sail' : kind)[0]
    const { x, z } = chartToWorld(map, slip.px, slip.py)
    const side = kind === 'eclipse' ? -1 : 1
    const hit = (x: number, z: number, yaw: number) => blocked(world, x, z, yaw, 0)
    // The sloop is widest aft of centre. Give it enough angle for the
    // forward shoulder to touch first, as on the straighter-sided hulls.
    const yaw = slip.yaw + side * (kind === 'sail' ? 0.2 : 0.04)
    const start = approach(hit, x, z, yaw, side * Math.cos(slip.yaw), -side * Math.sin(slip.yaw))!
    expect(start).not.toBeNull()
    const boat = { ...start, speed: 0.2, sway: side * 0.2, yawRate: 0 }
    const along = () => boat.speed * Math.cos(boat.yaw - slip.yaw) - boat.sway * Math.sin(boat.yaw - slip.yaw)
    const initial = along()
    const contact = dockContact(kind, world, () => 0)
    const drive = bridgeOrders(), sub = subState()
    function coast(p: Pose, dt: number) {
      if (kind === 'sail') stepMotion(p, drive, dt)
      if (kind === 'ferry') stepFerry(p, { bowAz: 0, sternAz: 0, bowThrust: 0, sternThrust: 0 }, dt)
      if (kind === 'eclipse') stepEclipse(p, drive, drive, dt)
      if (kind === 'triton') stepTriton(p, sub, diveOrders(), dt)
    }
    for (let i = 0; i < 12; i++) {
      const before = { ...boat }
      integrate(boat, 1 / 60, hit, coast, undefined, contact)
      expect(shift(boat, before)).toBeLessThan(0.008)
      expect(hit(boat.x, boat.z, boat.yaw)).toBe(false)
    }
    expect(along()).toBeGreaterThan(0.9 * initial)
    expect(side * boat.yawRate).toBeLessThan(0)
  })

  it('checks the touching end without kicking the motorboat back or stopping its slide', () => {
    const world = worldFor('motor')
    const finger = fingerBerths(map)[0]
    const hit = (x: number, z: number, yaw: number) => blocked(world, x, z, yaw, 0)
    for (const end of [-1, 1]) {
      const start = approach(hit, finger.x - 16, finger.z, end * 0.15, 1, 0)!
      const boat = { ...start, speed: 0.4, sway: 0.2, yawRate: 0 }
      const motor = createOutboard()
      const contact = dockContact('motor', world, () => 0)
      for (let i = 0; i < 12; i++) {
        const before = { ...boat }
        integrate(boat, 1 / 60, hit, (p, dt) => stepMotor(p, motor, 0, 0, dt), undefined, contact)
        expect(shift(boat, before)).toBeLessThan(0.01)
        expect(hit(boat.x, boat.z, boat.yaw)).toBe(false)
      }
      expect(boat.speed).toBeGreaterThan(0.35)
      expect(end * boat.yawRate).toBeLessThan(-0.01)
    }
  })

  it('lets the motorboat stern swing when the bow is against a finger', () => {
    const world = worldFor('motor')
    const finger = fingerBerths(map)[0]
    const yaw = -Math.PI / 2
    const hit = (x: number, z: number, y: number) => blocked(world, x, z, y, 0)
    const contact = approach(hit, finger.x + 16, finger.z, yaw, -1, 0)
    expect(contact).not.toBeNull()
    const pose: Pose = { ...contact!, speed: 0, sway: 0, yawRate: 0 }
    const start = ends(pose, 3.8)
    const motor = createOutboard()
    const dock = dockContact('motor', world, () => 0)
    for (let i = 0; i < 6 / 0.05; i++) {
      integrate(pose, 0.05, hit, (p, dt) => stepMotor(p, motor, 0.4, 1, dt), (x, z, y) => hullOverlap(world, x, z, y, 0), dock)
    }
    const now = ends(pose, 3.8)
    expect(Math.abs(pose.yaw - yaw)).toBeGreaterThan(0.4)
    expect(shift(now.stern, start.stern)).toBeGreaterThan(1)
  })
})
