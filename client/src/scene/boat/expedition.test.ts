import { afterEach, describe, expect, it } from 'vitest'
import type { PadSample } from '../../input/gamepad'
import type { MapData } from '../../map/mapData'
import type { ShipMessage } from '../../net/protocol'
import { CHART_MPP, type DockBox } from '../harborLayout'
import { blocked, hullPenetration, type ColliderWorld } from './collision'
import { transfer } from './cradle'
import { dockingTimer } from './docking'
import { bridge, dive, expeditionPad, resetExpedition, sub } from './expeditionControls'
import { bridgeOrders, diveOrders, eclipse, stepEclipse, stepTriton, subState, triton, wrap, yachtLoad } from './expeditionDynamics'
import { buildEclipse, buildTriton, eclipseShape, tritonShape } from './expeditionGeometry'
import { spawnPose } from './physics'
import { hullShape } from './shapes'
import { MS_TO_KN } from './wind'

const idle = { x: 0, z: 0, yaw: 0, speed: 0, sway: 0, yawRate: 0 }
const dt = 0.05

function lake(depth = 40): ColliderWorld {
  return {
    shape: tritonShape, discs: [], boxes: [], trees: { cell: 64, maxR: 0, buckets: new Map() },
    terrain: { heights: new Float32Array(4).fill(-depth), worldWidth: 2000, worldDepth: 2000, nx: 2, segX: 1, segZ: 1 },
  }
}

describe('Eclipse', () => {
  it('uses screw offsets and astern gears to rotate without surge', () => {
    const f = yachtLoad(idle, { ...bridgeOrders(), port: -1, starboard: Math.sqrt(0.75) })
    expect(f.yaw).toBeGreaterThan(0)
    expect(f.surge).toBeCloseTo(0)
    expect(yachtLoad(idle, { ...bridgeOrders(), port: 1 }).yaw).toBeLessThan(0)
  })

  it('steers on wash or coasting flow with the pod stopped, reversing when backing', () => {
    const helm = { ...bridgeOrders(), rudder: 1 }
    expect(yachtLoad(idle, helm).yaw).toBe(0)
    expect(yachtLoad({ ...idle, speed: 4 }, helm).yaw).toBeLessThan(0)
    expect(yachtLoad({ ...idle, speed: -4 }, helm).yaw).toBeGreaterThan(0)
    expect(yachtLoad(idle, { ...helm, port: 1, starboard: 1 }).yaw).toBeLessThan(0)
  })

  it('loses tunnel authority at speed and balances both tunnels against the pod alongside', () => {
    const bow = { ...bridgeOrders(), bow: -1 }
    const f = yachtLoad(idle, bow)
    expect(f.sway).toBeGreaterThan(0)
    expect(f.yaw).toBeGreaterThan(0)
    expect(yachtLoad({ ...idle, speed: 10 }, bow).sway).toBeLessThan(f.sway / 10)
    const crab = { ...bow, az: Math.PI / 2, pod: Math.sqrt(f.yaw / (-eclipse.podZ * eclipse.podN)) }
    const p = { ...idle }
    for (let i = 0; i < 200; i++) stepEclipse(p, crab, crab, dt)
    expect(p.x).toBeGreaterThan(0.5)
    expect(p.z).toBeCloseTo(0)
    expect(p.yaw).toBeCloseTo(0)
  })

  it('slews across ±π, ramps through neutral and coasts', () => {
    const p = { ...idle, speed: 6 }
    const drive = { ...bridgeOrders(), az: Math.PI - 0.03 }
    stepEclipse(p, drive, { ...bridgeOrders(), port: 1, az: -Math.PI + 0.1 }, dt)
    expect(drive.az).toBeCloseTo(Math.PI - 0.03 + dt * eclipse.slew)
    expect(drive.port).toBeCloseTo(0.01)
    stepEclipse(p, drive, { ...bridgeOrders(), port: -1 }, dt)
    expect(drive.port).toBeCloseTo(0)
    expect(p.speed).toBeGreaterThan(5.9)
    expect(p.speed).toBeLessThan(6)
  })

  it('settles in the design speed range', () => {
    const p = { ...idle }, drive = bridgeOrders()
    const order = { ...drive, port: 1, starboard: 1, pod: 1 }
    for (let i = 0; i < 8000; i++) stepEclipse(p, drive, order, dt)
    expect(p.speed * MS_TO_KN).toBeGreaterThan(21)
    expect(p.speed * MS_TO_KN).toBeLessThan(25)
  })

  it('requires a long face alongside, low angular motion and idle propulsion to moor', () => {
    const tick = dockingTimer('eclipse')
    const dock = { kind: 'deck', x: 13, z: 0, rotationY: Math.PI / 2, length: 80, thickness: 2 } as DockBox
    expect(tick(0, [dock], { ...idle, yawRate: 0.01 }, false, false)?.state).toBe('near')
    expect(tick(1, [dock], idle, false, false)?.state).toBe('countdown')
    expect(tick(5, [dock], idle, false, false)?.state).toBe('moored')
    expect(tick(6, [dock], idle, true, false)?.state).toBe('near')
    expect(tick(7, [{ ...dock, length: 15 }], idle, false, false)).toBeNull()
  })
})

describe('Triton', () => {
  it('mixes opposite signed thrust for yaw and symmetric thrust for three knots', () => {
    const p = { ...idle }, state = subState(), order = { ...diveOrders(), turn: 1 }
    for (let i = 0; i < 40; i++) stepTriton(p, state, order, dt)
    expect(p.yaw).toBeLessThan(0)
    expect(p.speed).toBe(0)
    expect(state.port).toBe(-state.starboard)
    order.turn = 0
    order.ahead = 1
    for (let i = 0; i < 800; i++) stepTriton(p, state, order, dt)
    expect(p.speed * MS_TO_KN).toBeCloseTo(3, 1)
    order.ahead = -1
    for (let i = 0; i < 200; i++) stepTriton(p, state, order, dt)
    expect(p.speed).toBeLessThan(0)
  })

  it('restores disturbed angles through damped torques, without pitching on vertical thrust', () => {
    const state = { ...subState(), pitch: 0.3, roll: -0.4 }
    const order = { ...diveOrders(), up: -1 }
    const p = { ...idle }
    stepTriton(p, state, order, dt)
    expect(state.pitchRate).toBeLessThan(0)
    expect(state.rollRate).toBeGreaterThan(0)
    expect(state.roll).toBeLessThan(-0.35)
    for (let i = 0; i < 300; i++) stepTriton(p, state, order, dt)
    expect(state.pitch).toBeCloseTo(0, 3)
    expect(state.roll).toBeCloseTo(0, 3)
    expect(state.down).toBeGreaterThan(0)
  })

  it('bounds ballast, surface and bottom and ascends unpowered after blowing', () => {
    const p = { ...idle }, state = subState(), order = { ...diveOrders(), ballast: 1 }
    for (let i = 0; i < 500; i++) stepTriton(p, state, order, dt, 3)
    expect(state).toMatchObject({ ballast: triton.variable, depth: 3, down: 0, lift: 0 })
    order.ballast = -1
    for (let i = 0; i < 600; i++) stepTriton(p, state, order, dt, 3)
    expect(state).toMatchObject({ ballast: 0, depth: 0, down: 0, lift: 0 })
    order.ballast = 0
    stepTriton(p, state, order, dt)
    expect(state.ballast).toBe(0)
  })

  it('rejects a ballast disturbance with PID then yields to manual descent', () => {
    const p = { ...idle }, state = { ...subState(), depth: 5, ballast: 210 }
    const order = diveOrders()
    order.depthTarget = 5
    for (let i = 0; i < 900; i++) stepTriton(p, state, order, dt)
    expect(state.depth).toBeCloseTo(5, 2)
    expect(state.lift).toBeGreaterThan(0)
    order.up = -1
    for (let i = 0; i < 20; i++) stepTriton(p, state, order, dt)
    expect(order.depthTarget).toBeNull()
    expect(state.down).toBeGreaterThan(0)
  })

  it('takes the short way across north and releases heading on manual yaw', () => {
    const p = { ...idle, yaw: Math.PI - 0.08 }, state = subState(), order = diveOrders()
    order.headingTarget = -Math.PI + 0.08
    stepTriton(p, state, order, dt)
    expect(p.yawRate).toBeGreaterThan(0)
    for (let i = 0; i < 600; i++) stepTriton(p, state, order, dt)
    expect(wrap(p.yaw - order.headingTarget)).toBeCloseTo(0, 2)
    order.turn = -1
    stepTriton(p, state, order, dt)
    expect(order.headingTarget).toBeNull()
  })
})

describe('fleet and controls', () => {
  afterEach(resetExpedition)
  it('keeps the deck, keel and depth bands separate and clears every spawn slot', () => {
    expect(blocked(lake(5.8), 0, 0, 0, 0, eclipseShape)).toBe(true)
    expect(blocked(lake(6.1), 0, 0, 0, 0, eclipseShape)).toBe(false)
    expect(blocked(lake(8), 0, 0, 0, -6.6)).toBe(true)
    expect(hullPenetration(tritonShape, 0, 0, 0, -7, 0, 0, 0, 0, Infinity, eclipseShape)).toBe(0)
    expect(hullPenetration(tritonShape, 0, 0, 0, -6, 0, 0, 0, 0, Infinity, eclipseShape)).toBeGreaterThan(0)
    const map = { metersPerPixel: CHART_MPP, width: 1024, height: 768, isLand: () => false } as unknown as MapData
    const a = spawnPose(map, 0, 'eclipse')
    for (const kind of ['motor', 'sail', 'ferry', 'eclipse', 'triton'] as const) {
      for (let i = 1; i < 8; i++) {
        const b = spawnPose(map, i, kind)
        expect(hullPenetration(eclipseShape, a.x, a.z, a.yaw, 0, b.x, b.z, b.yaw, 0, Infinity, hullShape(kind))).toBe(0)
      }
    }
  })

  it('boards, rides, blocks unsafe launch, deploys, recovers and handles a lost carrier', () => {
    const p = { ...idle }, state = subState(), world = lake()
    const ship: ShipMessage = { ...idle, kind: 'eclipse', sink: 0, playerId: 'Y', name: 'Y',
      rudder: 0, port: 0, starboard: 0, ram: '', hoist: 0, boom: 0, jibHoist: 0, clew: 0,
      vane: 0, luff: 0, jibLuff: 0, spinHoist: 0, spinLuff: 0 }
    const tick = (request?: string, fleet = [ship]) => transfer(state, p, idle, fleet, 'T', world, 0, request)
    tick('Y')
    expect(state.carrier).toBe('Y')
    ship.x = 20
    ship.speed = 1
    expect(tick('launch')?.enabled).toBe(false)
    expect(p.x).toBe(20)
    ship.speed = 0
    expect(tick('launch', [ship, { ...ship, kind: 'motor', playerId: 'M', z: -88 }])?.enabled).toBe(false)
    tick('launch')
    expect(p.z).toBe(-88)
    expect(state.carrier).toBeUndefined()
    state.depth = 1
    expect(tick('Y')).toBeNull()
    state.depth = 0
    tick('Y')
    expect(state.carrier).toBe('Y')
    tick(undefined, [])
    expect(state.carrier).toBeUndefined()
    expect(p).toEqual(idle)
  })

  it('maps pad buttons once, releases on disconnect and leaves idle touch axes alone', () => {
    const pad: PadSample = { id: 'test', index: 0, mapping: 'standard', axes: [1, -1, 0, 0], buttons: [1, 1, 0, 0, 1] }
    sub.depth = 6
    dive.up = 0.25
    expeditionPad('triton', pad, dt)
    expeditionPad('triton', pad, dt)
    expect(dive).toMatchObject({ ahead: 1, turn: 1, ballast: 1, depthTarget: 6, up: 0.25 })
    expeditionPad('triton', undefined, dt)
    expect(dive).toMatchObject({ ahead: 0, turn: 0, ballast: 0, up: 0.25 })
    expeditionPad('eclipse', pad, dt)
    expect(bridge).toMatchObject({ port: 1, starboard: 0, rudder: 1 })
  })

  it('batches each vessel into one low-poly draw', () => {
    for (const mesh of [buildEclipse(), buildTriton()]) {
      expect(mesh.geometry.index!.count / 3).toBeLessThan(3000)
      expect(mesh.geometry.attributes.position.array.every(Number.isFinite)).toBe(true)
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  })
})
