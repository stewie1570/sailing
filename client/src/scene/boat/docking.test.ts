import { describe, expect, it } from 'vitest'
import type { MapData } from '../../map/mapData'
import { alongsidePose, besidePackage, dockPoint } from '../challenge'
import { CHART_MPP, dockBoxes, fingerBerths } from '../harborLayout'
import { createDockingTimer } from './docking'
import { stepMotion } from './dynamics'
import { createMooringLines } from './mooringLines'
import { formatDocking } from './telemetry'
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

  it('draws lines at every finger and hides them on departure', () => {
    const lines = createMooringLines(chart)
    for (const berth of fingerBerths(chart)) {
      const boat = { ...alongsidePose(berth), ...stopped }
      const tick = createDockingTimer()
      tick(0, lines.docks, boat, drive, sail)
      const status = tick(3.5, lines.docks, boat, drive, sail)
      lines.update(status?.state === 'moored' ? status.dock : null, boat, 0.1, 0.02)
      expect(lines.mesh.visible).toBe(true)
      expect(lines.mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true)
      lines.update(null, boat, 0, 0)
      expect(lines.mesh.visible).toBe(false)
    }
    lines.dispose()
  })
})
