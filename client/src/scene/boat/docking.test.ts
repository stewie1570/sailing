import { describe, expect, it } from 'vitest'
import { Matrix4, Vector3, type InstancedMesh } from 'three'
import type { MapData } from '../../map/mapData'
import { alongsidePose, besidePackage, dockPoint } from '../challenge'
import { berthsFor, CHART_MPP, chartToWorld, dockBoxes, dockPiles, fingerBerths, linkspanBerths } from '../harborLayout'
import { dockingTimer, haulAlongside, createDockingTimer, createFerryDockingTimer, createMotorDockingTimer } from './docking'
import { createOutboard, stepMotor } from './motorDynamics'
import { stepMotion } from './dynamics'
import { stepFerry } from './ferryDynamics'
import { createMooringLines } from './mooringLines'
import { MOTOR_LEADS } from './motorGeometry'
import { formatDocking } from './telemetry'
import { MOTOR_BEAM } from './vessel'
import { MS_TO_KN, WIND_SPEED_MAX } from './wind'

const chart = { metersPerPixel: CHART_MPP, width: 1024, height: 768 } as MapData
const docks = dockBoxes(chart)
const finger = fingerBerths(chart)[0]
const drive = { port: 0, starboard: 0, rudder: 0 }
const sail = { hoist: 0, sheet: 0, jibHoist: 0, jibPort: 0, jibStarboard: 0, spinHoist: 0 }
const wind = { blowYaw: 0.7, speed: WIND_SPEED_MAX }
const stopped = { speed: 0, sway: 0, yawRate: 0 }
const alongside = { ...alongsidePose(finger), ...stopped }

describe('automatic mooring', () => {
  it('ties the motorboat at a parcel finger and releases on a single burst astern', () => {
    const tick = createMotorDockingTimer()
    const boat = { ...alongside, speed: 0.1 }
    expect(tick(0, docks, boat, 0)?.state).toBe('countdown')
    const status = tick(3.5, docks, boat, 0)
    expect(status?.state).toBe('moored')
    stepMotor(boat, createOutboard(), 0, 1, 0.05, { wind, time: 3.5 }, status?.state === 'moored')
    expect(boat).toMatchObject(stopped)
    expect(besidePackage(finger, { ...boat, engines: false, sails: false, moored: true }, 'motor')).toBe(true)
    expect(tick(4, docks, boat, -0.25)?.state).toBe('near')
  })

  it('shows dockable in range and counts down to the exact frame the lines go on', () => {
    const tick = createDockingTimer()
    const boat = { ...alongside, speed: 0.2 }
    const step = (time: number) => {
      const status = tick(time, docks, boat, drive, sail)
      stepMotion(boat, drive, 0.05, { sail, wind, time }, status?.state === 'moored')
      return formatDocking(status)
    }
    expect(formatDocking(tick(5, docks, boat, { ...drive, port: 0.4 }, sail))).toBe('dockable')
    expect(formatDocking(tick(8, docks, boat, drive, { ...sail, hoist: 1 }))).toBe('dockable')
    expect(step(10)).toBe('dockable 3.5s')
    expect(step(11.25)).toBe('dockable 2.3s')
    expect(step(13.499)).toBe('dockable 0.1s')
    expect(boat.speed).toBeGreaterThan(0)
    expect(step(13.5)).toBe('')
    expect(boat).toMatchObject(stopped)
  })

  it('restarts after either engine or any sail comes back on, and casts off immediately', () => {
    for (const command of [{ port: -0.3 }, { starboard: 0.3 }, { hoist: 1 }, { jibHoist: 1 }, { spinHoist: 1 }]) {
      const tick = createDockingTimer()
      const running = (t: number) => tick(t, docks, alongside, { ...drive, ...command }, { ...sail, ...command })
      expect(tick(0, docks, alongside, drive, sail)?.state).toBe('countdown')
      expect(running(3)?.state).toBe('near')
      expect(formatDocking(tick(4, docks, alongside, drive, sail))).toBe('dockable 3.5s')
      expect(tick(7.49, docks, alongside, drive, sail)?.state).toBe('countdown')
      expect(tick(7.5, docks, alongside, drive, sail)?.state).toBe('moored')
      expect(running(8)?.state).toBe('near')
    }
  })

  it('holds both sides of a delivery finger through wind and swell without a challenge running', () => {
    for (const side of [1, -1] as const) {
      const tick = createDockingTimer()
      const start = alongsidePose(finger, side)
      const boat = { ...start, speed: 0.1, sway: 0.12, yawRate: -0.05 }
      tick(0, docks, boat, drive, sail)
      for (let i = 0; i < 600; i++) {
        const time = 3.5 + i / 20
        const status = tick(time, docks, boat, drive, sail)
        stepMotion(boat, drive, 0.05, { sail, wind, time }, status?.state === 'moored')
      }
      expect(boat).toEqual({ ...start, ...stopped })
    }
  })

  it('hides the hint away from wooden docks and starts fresh on reentry', () => {
    const tick = createDockingTimer()
    const offshore = { ...alongside, x: 0, z: 0 }
    expect(tick(0, docks, offshore, drive, sail)).toBeNull()
    expect(formatDocking(tick(10, docks, alongside, drive, sail))).toBe('dockable 3.5s')
    expect(formatDocking(tick(12, docks, offshore, drive, sail))).toBe('')
    expect(formatDocking(tick(14, docks, alongside, drive, sail))).toBe('dockable 3.5s')
    expect(tick(15, [{ ...finger, kind: 'mole', seam: 0 }], alongside, drive, sail)).toBeNull()
  })

  it('uses the same 1.2-knot limit for mooring and parcel transfer', () => {
    for (const kn of [1.2, 1.21, 2]) {
      const boat = { ...alongside, speed: -kn / MS_TO_KN }
      const tick = createDockingTimer()
      tick(0, docks, boat, drive, sail)
      expect(tick(3.5, docks, boat, drive, sail)?.state).toBe(kn <= 1.2 ? 'moored' : 'near')
      expect(besidePackage(finger, { ...boat, engines: false, sails: false, moored: true })).toBe(kn <= 1.2)
    }
  })

  it('takes lines at the tip too, without transferring a distant parcel', () => {
    const tip = dockPoint(finger, finger.length / 2 + 8)
    const boat = { ...tip, yaw: finger.rotationY - Math.PI / 2, ...stopped }
    expect(besidePackage(finger, { ...boat, engines: false, sails: false, moored: true })).toBe(false)
    const tick = createDockingTimer()
    tick(0, docks, boat, drive, sail)
    expect(tick(3.5, docks, boat, drive, sail)).toMatchObject({ state: 'moored', dock: { kind: 'finger' } })
  })

  it('shows the label alone while moving or turning too fast, then restarts the countdown', () => {
    for (const moving of [{ sway: 0.5, speed: 0.4 }, { yawRate: 0.13 }]) {
      const tick = createDockingTimer()
      tick(0, docks, alongside, drive, sail)
      expect(formatDocking(tick(3, docks, { ...alongside, ...moving }, drive, sail))).toBe('dockable')
      expect(formatDocking(tick(4, docks, alongside, drive, sail))).toBe('dockable 3.5s')
    }
  })

  it('uses the package thresholds for neutral and furled', () => {
    const tick = createDockingTimer()
    const status = tick(0, docks, alongside, { ...drive, port: 0.02 }, { ...sail, hoist: 0.04 })
    expect(status?.state).toBe('countdown')
  })

  it('keeps both low motorboat lines above the planks at either rail and through the swell', () => {
    const lines = createMooringLines(chart, 'motor')
    const dock = lines.docks.find(d => d.kind === 'finger' && d.length > 24)!
    const piles = dockPiles(lines.docks).filter(p => p.dock === dock)
    const matrix = new Matrix4()
    const point = new Vector3()
    const up = new Vector3(0, 1, 0)
    const radius = lines.mesh.geometry.parameters.radiusTop
    for (const side of [-1, 1]) {
      for (const gap of [0.02, 0.8]) {
        const across = side * (dock.thickness / 2 + MOTOR_BEAM / 2 + gap)
        const boat = { ...dockPoint(dock, 0, across), yaw: dock.rotationY + Math.PI / 2 }
        for (const heave of [-0.12, 0.12]) {
          const deck = new Matrix4().makeRotationX(heave / 3)
            .multiply(new Matrix4().makeRotationZ(-side * 0.06)).setPosition(0, heave / 2, 0)
          lines.update(dock, boat, heave, deck)
          expect(lines.mesh.count).toBeGreaterThan(0)
          for (let i = 0; i < lines.mesh.count; i++) {
            lines.mesh.getMatrixAt(i, matrix)
            if (i % (lines.mesh.count / 2) === 0) {
              point.set(0, -0.5, 0).applyMatrix4(matrix)
              expect(MOTOR_LEADS.some(lead => lead.clone().applyMatrix4(deck).distanceTo(point) < 0.005)).toBe(true)
            }
            for (let j = 0; j <= 20; j++) {
              point.set(0, j / 20 - 0.5, 0).applyMatrix4(matrix)
              // With the boat parallel to the dock, local +x points across it.
              if (Math.abs(across - point.x) <= dock.thickness / 2) {
                expect(point.y + heave - radius).toBeGreaterThanOrEqual(dock.y + dock.height)
              }
            }
            if ((i + 1) % (lines.mesh.count / 2) === 0) {
              point.applyAxisAngle(up, boat.yaw)
              const pile = piles.find(p => Math.hypot(point.x + boat.x - p.x, point.z + boat.z - p.z) < 0.01)!
              expect(point.y + heave).toBeGreaterThan(pile.y + 0.75 * pile.height)
              expect(point.y + heave).toBeLessThan(pile.y + pile.height)
            }
          }
        }
        lines.update(null, boat, 0)
      }
    }
    lines.dispose()
  })

  it('draws lines at every finger and hides them on departure', () => {
    const lines = createMooringLines(chart)
    for (const berth of fingerBerths(chart)) {
      const boat = { ...alongsidePose(berth), ...stopped }
      const tick = createDockingTimer()
      tick(0, lines.docks, boat, drive, sail)
      const status = tick(3.5, lines.docks, boat, drive, sail)
      lines.update(status?.state === 'moored' ? status.dock : null, boat, 0.1, new Matrix4().makeRotationZ(0.02))
      expect(lines.mesh.visible).toBe(true)
      expect(lines.mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true)
      lines.update(null, boat, 0)
      expect(lines.mesh.visible).toBe(false)
    }
    lines.dispose()
  })
})

it('hauls Eclipse parallel on either rail with two bow and two stern lines', () => {
  const lines = createMooringLines(chart, 'eclipse')
  for (const dock of lines.docks.filter(d => d.yachtPier === 'berth')) {
    const nx = Math.sin(dock.rotationY), nz = Math.cos(dock.rotationY)
    for (const side of [-1, 1]) for (const heading of [-1, 1]) {
      const tick = dockingTimer('eclipse')
      const start = side * (dock.thickness / 2 + 11.2 + 2.8)
      const yaw = dock.rotationY + heading * Math.PI / 2
      const boat = { ...stopped, x: dock.x + start * nx, z: dock.z + start * nz, yaw: yaw + 0.03 }
      expect(tick(0, [dock], boat, false, false)?.state).toBe('countdown')
      const across = () => (boat.x - dock.x) * nx + (boat.z - dock.z) * nz
      for (let i = 0; i < 90; i++) {
        expect(tick(3.5 + i * 0.05, [dock], boat, false, false)?.state).toBe('moored')
        lines.update(dock, boat, 0)
        const before = across()
        haulAlongside(boat, dock, 0.05)
        expect(Math.abs(across() - before)).toBeLessThanOrEqual(0.051)
      }
      expect(boat.yaw).toBeCloseTo(yaw)
      expect(side * across() - dock.thickness / 2).toBeCloseTo(11.24)
      expect(lines.mesh.count).toBe(24)
      const ends = []
      for (let i = 0; i < lines.mesh.count; i += 6) {
        const matrix = new Matrix4()
        lines.mesh.getMatrixAt(i, matrix)
        const start = new Vector3(0, -0.5, 0).applyMatrix4(matrix)
        expect(Math.sign(start.x)).toBe(side * heading)
        ends.push(Math.sign(start.z))
      }
      expect(ends.sort()).toEqual([-1, -1, 1, 1])
      lines.update(null, boat, 0)
    }
  }
  lines.dispose()
})

it('draws thicker mooring lines for Eclipse than for the ferry', () => {
  const yacht = createMooringLines(chart, 'eclipse')
  const ferry = createMooringLines(chart, 'ferry')
  const sail = createMooringLines(chart)
  expect(yacht.mesh.geometry.parameters.radiusTop).toBeGreaterThan(ferry.mesh.geometry.parameters.radiusTop)
  expect(ferry.mesh.geometry.parameters.radiusTop).toBeGreaterThan(sail.mesh.geometry.parameters.radiusTop)
  yacht.dispose()
  ferry.dispose()
  sail.dispose()
})

describe('ferry mooring', () => {
  const pods = { bowAz: 0, sternAz: 0, bowThrust: 0, sternThrust: 0 }
  const slips = berthsFor('ferry')
  function atRamp(slip: typeof slips[number]) {
    const centre = chartToWorld(chart, slip.px, slip.py)
    // Move from the middle of the pocket to about a metre off the ramp.
    return {
      x: centre.x + 5 * Math.sin(slip.yaw),
      z: centre.z + 5 * Math.cos(slip.yaw),
      yaw: slip.yaw,
      ...stopped,
    }
  }

  const wallPiles = dockPiles(docks).filter((p) => p.dock.ferryTerminal && p.dock.kind === 'finger')

  // Follow the actual cylinders from each rail to a pile on its own side.
  function checkSideLines(mesh: InstancedMesh, boat: ReturnType<typeof atRamp>, id: string) {
    const segments = mesh.count / 2
    const sides = new Set<number>()
    for (const first of [0, segments]) {
      const matrix = new Matrix4()
      mesh.getMatrixAt(first, matrix)
      const rail = new Vector3(0, -0.5, 0).applyMatrix4(matrix)
      const side = Math.sign(rail.x)
      sides.add(side)
      let end = rail
      for (let j = first; j < first + segments; j++) {
        mesh.getMatrixAt(j, matrix)
        const next = new Vector3(0, 0.5, 0).applyMatrix4(matrix)
        expect(next.x * side, id).toBeGreaterThan(end.x * side)
        end = next
      }
      end.applyAxisAngle(new Vector3(0, 1, 0), boat.yaw)
      expect(wallPiles.some((p) => Math.hypot(p.x - boat.x - end.x, p.z - boat.z - end.z) < 0.01), id).toBe(true)
    }
    expect(sides.size, id).toBe(2)
  }

  it('takes lines bow or stern first at every linkspan, including the extended quays', () => {
    const lines = createMooringLines(chart, 'ferry')
    const targets = linkspanBerths(chart)
    for (const [i, slip] of slips.entries()) {
      for (const turn of [0, Math.PI]) {
        const boat = atRamp(slip)
        boat.yaw += turn
        const tick = createFerryDockingTimer()
        expect(formatDocking(tick(0, lines.docks, boat, pods)), slip.id).toBe('dockable 3.5s')
        const crosswind = { blowYaw: boat.yaw + Math.PI / 2, speed: WIND_SPEED_MAX }
        for (let frame = 0; frame < 70; frame++) {
          const time = frame / 20
          const status = tick(time, lines.docks, boat, pods)
          stepFerry(boat, pods, 0.05, { wind: crosswind, time }, status?.state === 'moored')
        }
        expect(boat.sway).toBeGreaterThan(0)
        const status = tick(3.5, lines.docks, boat, pods)
        expect(status?.state, slip.id).toBe('moored')
        lines.update(status?.state === 'moored' ? status.dock : null, boat, 0.1)
        expect(lines.mesh.visible, slip.id).toBe(true)
        expect(lines.mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true)
        checkSideLines(lines.mesh, boat, slip.id)
        expect(besidePackage(targets[i], { ...boat, moored: true, sails: false, engines: false }, 'ferry')).toBe(true)
        lines.update(null, boat, 0)
        expect(lines.mesh.visible).toBe(false)
      }
    }
    lines.dispose()
  })

  it('can lie alongside a ferry wall but ignores ordinary fingers, walkways and breakwaters', () => {
    const tick = createFerryDockingTimer()
    const wall = docks.find((d) => d.kind === 'finger' && d.ferryTerminal)!
    const alongside = (dock: typeof wall) => ({
      ...dockPoint(dock, 0, dock.thickness / 2 + 6),
      yaw: dock.rotationY + Math.PI / 2,
      ...stopped,
    })
    const boat = alongside(wall)
    tick(0, docks, boat, pods)
    expect(tick(3.5, docks, boat, pods)).toEqual({ state: 'moored', dock: wall })
    for (const kind of ['finger', 'deck', 'mole'] as const) {
      const dock = docks.find((d) => d.kind === kind && !d.ferryTerminal)!
      expect(tick(4, [dock], alongside(dock), pods)).toBeNull()
    }
    expect(formatDocking(tick(5, docks, boat, pods))).toBe('dockable 3.5s')
    expect(tick(9, [], boat, pods)).toBeNull()
  })

  it('waits for low speed and little turn, holds against wind and swell and casts off with either pod', () => {
    for (const command of [{ bowThrust: -0.3 }, { sternThrust: 0.3 }]) {
      const tick = createFerryDockingTimer()
      const start = atRamp(slips[0])
      const boat = { ...start, speed: 0.15, sway: 0.1 }
      expect(tick(0, docks, boat, pods)?.state).toBe('countdown')
      expect(formatDocking(tick(2, docks, { ...boat, sway: 0.2 }, pods))).toBe('dockable')
      expect(tick(3, docks, { ...boat, yawRate: 0.13 }, pods)?.state).toBe('near')
      expect(tick(4, docks, boat, { ...pods, ...command })?.state).toBe('near')
      expect(formatDocking(tick(5, docks, boat, pods))).toBe('dockable 3.5s')
      expect(tick(8.49, docks, boat, pods)?.state).toBe('countdown')
      for (let i = 0; i < 200; i++) {
        const time = 8.5 + i / 20
        const status = tick(time, docks, boat, pods)
        stepFerry(boat, pods, 0.05, { wind, time }, status?.state === 'moored')
      }
      expect(boat).toEqual(start)
      const thrust = { ...pods, ...command }
      const released = tick(19, docks, boat, thrust)
      expect(released?.state).toBe('near')
      stepFerry(boat, thrust, 0.05, { wind, time: 19 }, released?.state === 'moored')
      expect(boat.speed).not.toBe(0)
      expect(formatDocking(tick(20, docks, boat, pods))).toBe('dockable 3.5s')
    }
  })
})
