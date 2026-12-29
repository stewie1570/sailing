import { afterEach, describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import type { PadSample } from '../../input/gamepad'
import type { MapData } from '../../map/mapData'
import type { ShipMessage } from '../../net/protocol'
import { CHART_MPP, type DockBox } from '../harborLayout'
import { blocked, hullClearance, hullPenetration, type ColliderWorld } from './collision'
import { aft, anchorYacht, HOLD_SECONDS, launchClear, launchReady, LIFT_SECONDS, newCradle, recoveryReady, stepCradle } from './cradle'
import { dockingTimer } from './docking'
import { dockContact } from './dockContact'
import { dive, driveExpedition, resetExpedition, stick, sub, thrustStick } from './expeditionControls'
import { bridgeOrders, diveOrders, eclipse, stepEclipse, stepTriton, subState, triton, wrap, yachtLoad } from './expeditionDynamics'
import { buildEclipse, buildTriton, eclipseShape, tritonShape } from './expeditionGeometry'
import { clearDiveCeiling, integrate, spawnPose } from './physics'
import { hullShape } from './shapes'
import { slingPosition } from './useSternRig'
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

  it('turns the CO1400 pod through 180° in 15 seconds', () => {
    const p = { ...idle }, drive = bridgeOrders()
    const order = { ...drive, az: Math.PI }
    for (let i = 0; i < 150; i++) stepEclipse(p, drive, order, dt)
    expect(drive.az).toBeCloseTo(Math.PI / 2)
    expect(order.az).toBe(Math.PI)
    for (let i = 0; i < 150; i++) stepEclipse(p, drive, order, dt)
    expect(Math.abs(drive.az)).toBeCloseTo(Math.PI)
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
  it.each([-1, 1])('slides %i without turning, changing depth or allowing pickup under thrust', slide => {
    const p = { ...idle }, state = subState()
    const order = { ...diveOrders(), slide, headingTarget: 0, depthTarget: 0 }
    expect(recoveryReady(p, state, order)).toBe(false)
    for (let i = 0; i < 20; i++) stepTriton(p, state, order, dt)
    expect(p.x * slide).toBeLessThan(0)
    expect(p).toMatchObject({ yaw: 0, z: 0 })
    expect(state.depth).toBe(0)
    expect(order).toMatchObject({ headingTarget: 0, depthTarget: 0 })
    order.slide = 0
    expect(recoveryReady(p, state, order)).toBe(false)
    for (let i = 0; i < 20; i++) stepTriton(p, state, order, dt)
    expect(recoveryReady(p, state, order)).toBe(true)
  })

  it('slides against the anchored yacht at the surface and can still dive under it', () => {
    const yacht = (x: number, z: number, yaw: number, heave: number) =>
      hullPenetration(tritonShape, x, z, yaw, heave, 0, 0, 0, 0, 0.001, eclipseShape) > 0
    const state = subState(), orders = diveOrders()
    const contact = dockContact('triton', lake(), () => -state.depth, yacht)
    const hit = (x: number, z: number, yaw: number) => yacht(x, z, yaw, -state.depth)
    const p = { ...idle, x: 12.7, speed: 0.2, sway: -0.2 }
    expect(hit(p.x, p.z, p.yaw)).toBe(false)
    let touched = false
    for (let i = 0; i < 100; i++) {
      const x = p.x
      integrate(p, dt, hit, (body, step) => stepTriton(body, state, orders, step), undefined, contact)
      expect(hit(p.x, p.z, p.yaw)).toBe(false)
      expect(Math.abs(p.x - x)).toBeLessThan(0.012)
      if (p.sway > -0.01) {
        touched = true
        break
      }
    }
    expect(touched).toBe(true)
    expect(p.speed).toBeGreaterThan(0.1)
    expect(contact.obstacle(12, 0, 0)).toBeDefined()
    state.depth = 12
    expect(contact.obstacle(12, 0, 0)).toBeUndefined()
    expect(hit(0, 0, 0)).toBe(false)
  })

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

  it('allows diving under the raised stern but stops at its underside, drive and keel', () => {
    function contact(x: number, z: number, depth: number) {
      const pen = hullPenetration(tritonShape, x, z, 0, -depth, 0, 0, 0, 0, Infinity, eclipseShape)
      // The other helm must see the same contact, including after a turn.
      const reverse = hullPenetration(eclipseShape, 0, 0, Math.PI / 2, 0, z, -x, Math.PI / 2, -depth, Infinity, tritonShape)
      expect(reverse).toBeCloseTo(pen)
      const gap = hullClearance(tritonShape, x, z, 0, -depth, 0, 0, 0, 0, eclipseShape)
      expect(gap === 0).toBe(pen > 0)
      return pen > 0
    }
    expect(contact(0, -82, 0)).toBe(false)
    expect(contact(0, -80, 0)).toBe(true)
    expect(contact(0, -80, 3)).toBe(false)
    expect(contact(0, -71, 3)).toBe(false)
    expect(contact(0, -71, 2)).toBe(true)
    expect(contact(0, eclipse.podZ, 3)).toBe(true)
    for (const side of [-1, 1]) {
      const x = side * eclipse.screwX
      expect(contact(x, eclipse.rudderZ, 4)).toBe(true)
      expect(contact(x, eclipse.screwZ, 4)).toBe(true)
      expect(contact(x, eclipse.screwZ, 7)).toBe(false)
      expect(contact(x, -59, 4)).toBe(true)
    }
    expect(contact(0, -55, 4)).toBe(true)
    expect(contact(0, -55, 7)).toBe(false)
    expect(contact(0, 77, 5)).toBe(false)
  })

  it('lets the falling keel nudge a diver down without ejecting it sideways or through the bed', () => {
    const diver = { depth: 6.85, down: -0.1 }
    const blockedAt = (depth: number) =>
      hullPenetration(tritonShape, 0, 0, 0, -depth, 0, 0, 0, -0.1, Infinity, eclipseShape) > 0
    clearDiveCeiling(diver, depth => depth > 6.9 || blockedAt(depth))
    expect(diver.depth).toBe(6.85)
    clearDiveCeiling(diver, blockedAt)
    expect(diver.depth).toBeCloseTo(6.93, 2)
    expect(diver.down).toBe(0)
    expect(blockedAt(diver.depth)).toBe(false)
  })

  it('rejects a moving, powered, shallow or obstructed launch', () => {
    const site = aft(idle)
    const other: ShipMessage = { ...idle, ...site, kind: 'motor', sink: 0, playerId: 'M', name: 'M',
      rudder: 0, port: 0, starboard: 0, ram: '', hoist: 0, boom: 0, jibHoist: 0, clew: 0,
      vane: 0, luff: 0, jibLuff: 0, spinHoist: 0, spinLuff: 0 }
    expect(launchReady(idle, false)).toBe(true)
    expect(launchReady(idle, true)).toBe(false)
    expect(launchReady({ ...idle, speed: 1 }, false)).toBe(false)
    expect(launchReady({ ...idle, yawRate: 0.1 }, false)).toBe(false)
    expect(launchClear(lake(1), site, [], 0)).toBe(false)
    expect(launchClear(lake(), site, [other], 0)).toBe(false)
    expect(launchClear(lake(), site, [], 0)).toBe(true)
    const cradle = { ...newCradle(), requested: true, reason: 'Stern blocked' }
    stepCradle(cradle, dt, idle, sub, true)
    expect(cradle.phase).toBe('aboard')
    expect(cradle.requested).toBe(false)
    expect(cradle.anchor).toBeNull()
  })

  it('holds Eclipse at the launch heading and position until Triton is secured, then can re-anchor elsewhere', () => {
    const c = newCradle()
    const start = { ...idle, x: 241, z: -26, yaw: 1.2 }
    const ship = { ...start, speed: 0.15, sway: -0.1, yawRate: 0.002 }
    c.home = aft(ship)
    const boat = { ...idle, ...c.home }
    c.requested = true
    anchorYacht(c, ship)
    expect(ship).toEqual(start)
    stepCradle(c, 0, boat, sub, true)

    const hold = (seconds: number) => {
      // A disturbance to the mutable hull must never shift the pickup site.
      Object.assign(ship, { x: -5, z: 80, yaw: 0, speed: 1, sway: 2, yawRate: -0.3 })
      anchorYacht(c, ship)
      expect(ship).toEqual(start)
      expect(aft(ship)).toEqual(c.home)
      stepCradle(c, seconds, boat, sub, true)
    }
    expect(c.phase).toBe('launching')
    hold(LIFT_SECONDS)
    boat.x += 40
    hold(3600)
    expect(c.phase).toBe('away')
    expect(c.armed).toBe(true)
    boat.x = c.home.x
    hold(HOLD_SECONDS)
    expect(c.phase).toBe('recovering')
    hold(LIFT_SECONDS)
    expect(c.phase).toBe('aboard')
    expect(c.anchor).toBeNull()
    ship.x += 100
    anchorYacht(c, ship)
    expect(ship.x).toBe(start.x + 100)
  })

  it('clears the stern rail and connects to the actual pickup position at the waterline', () => {
    const hook = new Vector3()
    for (const water of [new Vector3(0, 0, -94), new Vector3(-3, 0.25, -90)]) {
      slingPosition(hook, water, 0)
      expect(hook.distanceTo(new Vector3(0, 7.8, -70))).toBeLessThan(1e-6)
      for (let i = 0; i <= 100; i++) {
        slingPosition(hook, water, i / 100)
        if (Math.abs(hook.z + 81.25) < 2.5) expect(hook.y).toBeGreaterThan(9)
      }
      expect(hook.distanceTo(water)).toBeLessThan(1e-6)
    }
  })

  it('can dive inside the circle, surface, idle and be recovered without driving away', () => {
    const c = newCradle()
    c.phase = 'away'
    c.travel = 1
    const p = { ...idle }
    function pilot(up: number, steps: number) {
      dive.up = up
      for (let i = 0; i < steps && c.phase === 'away'; i++) {
        stepTriton(p, sub, dive, dt)
        stepCradle(c, dt, p, sub, recoveryReady(p, sub, dive))
      }
    }
    pilot(-1, 120)
    expect(c.armed).toBe(true)
    pilot(1, 300)
    expect(sub.depth).toBe(0)
    expect(c.hold).toBe(0)
    pilot(0, 65)
    expect(c.phase).toBe('recovering')
  })

  it.each([-1, 1])('picks up a surfaced, idle sub with ballast order %i still selected', ballast => {
    const c = newCradle()
    c.phase = 'away'
    c.travel = 1
    const p = { ...idle, z: 8 }
    const tick = () => stepCradle(c, dt, p, sub, recoveryReady(p, sub, dive))
    tick()
    p.z = 5
    sub.ballast = 0
    dive.ballast = ballast
    for (let i = 0; i < HOLD_SECONDS / dt; i++) {
      stepTriton(p, sub, dive, dt)
      tick()
    }
    expect(c.phase).toBe('recovering')
  })

  it('blocks pickup during vertical motion even with idle jets', () => {
    sub.down = 0.3
    expect(recoveryReady(idle, sub, dive)).toBe(false)
  })

  it('requires a departure, then an uninterrupted stable stop before lifting back aboard', () => {
    const c = newCradle()
    c.home = aft({ x: 3, z: 9, yaw: Math.PI / 2 })
    expect(c.home.x).toBeCloseTo(-91)
    const p = { ...idle, ...c.home }
    const tick = (dt: number) => stepCradle(c, dt, p, sub, recoveryReady(p, sub, dive))
    c.requested = true
    tick(0)
    tick(LIFT_SECONDS / 2)
    expect(c.travel).toBeCloseTo(0.5)
    tick(LIFT_SECONDS / 2)
    tick(10)
    expect(c.phase).toBe('away')
    expect(c.armed).toBe(false)
    p.z += 9
    tick(1)
    p.z -= 9
    tick(HOLD_SECONDS / 2)
    expect(c.hold).toBeGreaterThan(0)
    stick(0.8, 0)
    tick(5)
    expect(c.hold).toBe(0)
    stick(0, 0)
    sub.lift = 0.08
    tick(5)
    sub.lift = 0
    sub.port = 0.1
    tick(5)
    sub.port = 0
    sub.depth = 2
    tick(5)
    sub.depth = 0
    p.yawRate = 0.1
    tick(5)
    p.yawRate = 0
    p.speed = 0.5
    tick(5)
    p.speed = 0
    expect(c.phase).toBe('away')
    tick(HOLD_SECONDS)
    expect(c.phase).toBe('recovering')
    tick(LIFT_SECONDS / 2)
    expect(c.travel).toBeCloseTo(0.5)
    tick(LIFT_SECONDS / 2)
    expect(c).toEqual(newCradle())
  })

  it('respects touch input, limits diagonal input and snaps to neutral near center', () => {
    stick(0.6, -0.4)
    driveExpedition('triton', [], dt)
    expect(dive).toMatchObject({ ahead: 0.6, turn: -0.4 })
    stick(1, 1)
    expect(Math.hypot(dive.ahead, dive.turn)).toBeCloseTo(1)
    stick(0.12, -0.09)
    expect(dive).toMatchObject({ ahead: 0, turn: 0 })
  })

  it('combines lift and slide on the blue touch stick independently of drive and turn', () => {
    stick(0.6, -0.4)
    thrustStick(-1, 1)
    expect(dive.up).toBeCloseTo(-Math.SQRT1_2)
    expect(dive.slide).toBeCloseTo(Math.SQRT1_2)
    thrustStick(0.1, -0.1)
    expect(dive).toMatchObject({ ahead: 0.6, turn: -0.4, up: 0, slide: 0 })
    thrustStick(0.04, -1)
    expect(dive).toMatchObject({ up: 0, slide: -1 })
    thrustStick(0, 0)
    expect(dive).toMatchObject({ ahead: 0.6, turn: -0.4, up: 0, slide: 0 })
  })

  it('maps pad buttons once, releases on disconnect and leaves idle touch axes alone', () => {
    const pad: PadSample = { id: 'test', index: 0, mapping: 'standard', axes: [1, -1, 0, 0], buttons: [1, 1, 0, 0, 1] }
    sub.depth = 6
    dive.up = 0.25
    driveExpedition('triton', [pad], dt)
    driveExpedition('triton', [pad], dt)
    expect(dive).toMatchObject({ ahead: 1, turn: 1, ballast: 1, depthTarget: 6, up: 0.25 })
    driveExpedition('triton', [], dt)
    expect(dive).toMatchObject({ ahead: 0, turn: 0, ballast: 0, up: 0.25 })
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
