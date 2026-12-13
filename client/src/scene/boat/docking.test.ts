import { describe, expect, it } from 'vitest'
import type { MapData } from '../../map/mapData'
import { alongsidePose, besidePackage, dockPoint } from '../challenge'
import { CHART_MPP, dockBoxes, fingerBerths } from '../harborLayout'
import { mooringDock } from './docking'
import { stepMotion } from './dynamics'
import { createMooringLines } from './mooringLines'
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
  it('holds both sides of a delivery finger through wind and swell without a challenge running', () => {
    for (const side of [1, -1] as const) {
      const start = alongsidePose(finger, side)
      const boat = { ...start, speed: 0.1, sway: 0.12, yawRate: -0.05 }
      expect(besidePackage(finger, { ...boat, engines: false, sails: false })).toBe(true)
      for (let i = 0; i < 600; i++) stepMotion(boat, drive, 0.05, { sail, wind, time: i / 20 }, docks)
      expect(boat).toEqual({ ...start, ...stopped })
    }
  })

  it('catches a sloop blown up to a dock by a 30 knot tailwind alone', () => {
    const start = dockPoint(finger, finger.length / 2 + 40, finger.thickness / 2 + 2.6)
    const boat = { ...start, yaw: finger.rotationY - Math.PI / 2, ...stopped }
    const air = { sail, wind: { blowYaw: boat.yaw, speed: WIND_SPEED_MAX } }
    const dock = { ...finger, kind: 'finger', seam: 0 } as const
    let approach = 0
    for (let i = 0; i < 1800; i++) {
      approach = boat.speed * MS_TO_KN
      if (stepMotion(boat, drive, 0.05, air, [dock])) break
    }
    expect(approach).toBeGreaterThan(1.5)
    expect(boat).toMatchObject(stopped)
  })

  it('uses the same two-knot limit for mooring and parcel transfer', () => {
    for (const kn of [2, 2.01]) {
      const boat = { ...alongside, speed: -kn / MS_TO_KN }
      expect(mooringDock(docks, boat, drive, sail) !== null).toBe(kn <= 2)
      expect(besidePackage(finger, { ...boat, engines: false, sails: false })).toBe(kn <= 2)
    }
  })

  it('takes lines at the tip too, without transferring a distant parcel', () => {
    const tip = dockPoint(finger, finger.length / 2 + 8)
    const boat = { ...tip, yaw: finger.rotationY - Math.PI / 2, ...stopped }
    expect(besidePackage(finger, { ...boat, engines: false, sails: false })).toBe(false)
    expect(mooringDock(docks, boat, drive, sail)?.kind).toBe('finger')
  })

  it('excludes open water, breakwaters and a hull still sliding or turning', () => {
    expect(mooringDock(docks, { ...alongside, x: 0, z: 0 }, drive, sail)).toBeNull()
    expect(mooringDock([{ ...finger, kind: 'mole', seam: 0 }], alongside, drive, sail)).toBeNull()
    for (const moving of [{ sway: 0.8, speed: 0.8 }, { yawRate: 0.13 }]) {
      expect(mooringDock(docks, { ...alongside, ...moving }, drive, sail)).toBeNull()
    }
  })

  it('casts off on either screw or any sail, using the package thresholds', () => {
    const boat = { ...alongside }
    expect(mooringDock(docks, boat, { ...drive, port: 0.02 }, { ...sail, hoist: 0.04 })).toBeTruthy()
    for (const command of [{ port: -0.3 }, { starboard: 0.3 }, { hoist: 1 }, { jibHoist: 1 }, { spinHoist: 1 }]) {
      const moving = { ...boat }
      const dock = stepMotion(moving, { ...drive, ...command }, 0.05, { sail: { ...sail, ...command }, wind, time: 1 }, docks)
      expect(dock).toBeNull()
      expect(moving).not.toEqual(boat)
    }
  })

  it('draws lines at every finger and hides them on departure', () => {
    const lines = createMooringLines(chart)
    for (const berth of fingerBerths(chart)) {
      const boat = { ...alongsidePose(berth), ...stopped }
      const dock = mooringDock(lines.docks, boat, drive, sail)
      lines.update(dock, boat, 0.1, 0.02)
      expect(lines.mesh.visible).toBe(true)
      expect(lines.mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true)
      lines.update(null, boat, 0, 0)
      expect(lines.mesh.visible).toBe(false)
    }
    lines.dispose()
  })
})
