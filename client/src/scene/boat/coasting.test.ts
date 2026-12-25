import { describe, expect, it } from 'vitest'
import { stepMotion } from './dynamics'
import { swell, type Pose } from './physics'
import { SAIL_LOA } from './vessel'
import { MS_TO_KN } from './wind'

const idle = { port: 0, starboard: 0, rudder: 0 }
const sail = { hoist: 0, sheet: 0, jibHoist: 0, jibPort: 0, jibStarboard: 0, spinHoist: 0 }
const rest: Pose = { x: 0, z: 0, yaw: 0, speed: 0, sway: 0, yawRate: 0 }

describe('coasting under bare poles', () => {
  it('brings the stern alongside without peeling the bow away as the keel takes hold', () => {
    for (const hz of [20, 60]) {
      for (const side of [-1, 1]) {
        // Bow initially steady across the dock, stern closing at 0.4 m/s.
        const boat = { ...rest, speed: 1.2 / MS_TO_KN, sway: side * 0.2, yawRate: -side * 0.4 / SAIL_LOA }
        for (let i = 0; i < 3 * hz; i++) stepMotion(boat, idle, 1 / hz)
        const swing = SAIL_LOA / 2 * Math.sin(boat.yaw)
        expect(Math.abs(boat.x + swing)).toBeLessThan(0.1)
        expect(side * (boat.x - swing)).toBeGreaterThan(0.5)
        expect(boat.speed).toBeGreaterThan(0.45)
      }
    }
  })

  it('engages each screw independently, cuts thrust in neutral and keeps helm control', () => {
    const boat = { ...rest, speed: 0.45 }
    const shafts = { port: 0.5, starboard: 0.5 }
    const turn = { port: 0, starboard: -0.7, rudder: -0.6 }
    const blade = stepMotion(boat, turn, 0.05, undefined, false, shafts)
    expect(blade).toBe(turn.rudder)
    expect(shafts.port).toBe(0)
    expect(shafts.starboard).toBeLessThan(0)
    expect(shafts.starboard).toBeGreaterThan(-0.2)
    for (let i = 0; i < 5; i++) stepMotion(boat, turn, 0.05, undefined, false, shafts)
    expect(shafts.starboard).toBe(turn.starboard)
    stepMotion(boat, idle, 0.05, undefined, false, shafts)
    expect(shafts).toEqual({ port: 0, starboard: 0 })
    expect(boat.speed).toBeGreaterThan(0)
    expect(boat.yawRate).toBeLessThan(0)
  })

  it('uses full engine orders at speed or with a raised sail', () => {
    const drive = { port: 1, starboard: -0.8, rudder: 0 }
    for (const [speed, hoist] of [[2, 0], [0.2, 1]]) {
      const shafts = { port: 0, starboard: 0 }
      const air = { wind: { speed: 0, blowYaw: 0 }, sail: { ...sail, hoist } }
      stepMotion({ ...rest, speed }, drive, 0.05, air, false, shafts)
      expect(shafts).toEqual({ port: drive.port, starboard: drive.starboard })
    }
  })

  it('keeps way in either direction, even below the old stop threshold', () => {
    for (const speed of [0.5, 0.02, -0.02, -0.5]) {
      const boat = { ...rest, speed }
      for (let i = 0; i < 100; i++) stepMotion(boat, idle, 0.05)
      expect(boat.speed / speed).toBeGreaterThan(0.6)
      expect(boat.speed / speed).toBeLessThan(1)
      expect(boat.z / speed).toBeGreaterThan(3)
    }
  })

  it('lets a pivot coast to a stop without spinning through another half turn', () => {
    const boat = { ...rest, yawRate: 0.15 }
    for (let i = 0; i < 600; i++) stepMotion(boat, idle, 0.05)
    expect(boat.yaw).toBeGreaterThan(0.2)
    expect(boat.yaw).toBeLessThan(Math.PI / 2)
    expect(Math.abs(boat.yawRate)).toBeLessThan(0.002)
  })

  it('drifts and turns downwind with the hull broadside, on either tack', () => {
    for (const sign of [-1, 1]) {
      const boat = { ...rest, yaw: sign * Math.PI / 2 }
      const wind = { blowYaw: 0, speed: 18 / MS_TO_KN }
      for (let i = 0; i < 200; i++) stepMotion(boat, idle, 0.05, { wind, sail })
      expect(boat.z).toBeGreaterThan(1)
      expect(boat.sway * sign).toBeLessThan(0)
      expect(boat.yawRate * sign).toBeLessThan(0)
      expect(Math.abs(boat.yaw)).toBeGreaterThan(Math.PI / 3)
    }
  })

  it('a headwind can carry the boat through zero into sternway', () => {
    const boat = { ...rest, speed: 0.1 }
    const wind = { blowYaw: Math.PI, speed: 10 }
    for (let i = 0; i < 200; i++) stepMotion(boat, idle, 0.05, { wind, sail })
    expect(boat.speed).toBeLessThan(-0.1)
    expect(boat.sway).toBeCloseTo(0)
  })

  it('moves down the standing swell in calm air and reverses with its phase', () => {
    const wind = { blowYaw: 0, speed: 0 }
    const speeds = [0, 20].map((time) => {
      const boat = { ...rest }
      stepMotion(boat, idle, 0.05, { wind, sail, time })
      expect(boat.speed * (swell(0, 6, time) - swell(0, -6, time))).toBeLessThan(0)
      expect(boat.sway * (swell(2, 0, time) - swell(-2, 0, time))).toBeLessThan(0)
      return boat.speed
    })
    expect(speeds[0] * speeds[1]).toBeLessThan(0)
  })

  it('gives similar drift at 20 and 60 frames per second in a strong breeze', () => {
    function drift(fps: number) {
      const boat = { ...rest, speed: 0.3, yaw: 0.7 }
      const wind = { blowYaw: -0.4, speed: 30 / MS_TO_KN }
      for (let i = 0; i < fps * 30; i++) stepMotion(boat, idle, 1 / fps, { wind, sail, time: i / fps })
      return boat
    }
    const slow = drift(20)
    const fast = drift(60)
    expect(Math.hypot(slow.x - fast.x, slow.z - fast.z)).toBeLessThan(0.1)
    expect(slow.yaw).toBeCloseTo(fast.yaw, 2)
    expect(Math.hypot(slow.speed, slow.sway)).toBeLessThan(1.2)
  })
})
