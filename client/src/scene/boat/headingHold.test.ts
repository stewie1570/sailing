import { beforeEach, describe, expect, it } from 'vitest'
import { stepMotion } from './dynamics'
import { getHelm, resetHelm, setControlDrag, setHeadingHold, updateHelm } from './helm'
import { resetSail } from './sail'
import { formatHeading } from './telemetry'

const DEG = Math.PI / 180
const stopped = { x: 0, z: 0, yaw: 0, speed: 0, sway: 0, yawRate: 0 }

describe('sloop heading hold', () => {
  beforeEach(() => {
    resetHelm()
    resetSail()
  })

  it('keeps the target through sail trim and unchanged controls, and centres on release', () => {
    updateHelm({ rudder: 0.6, port: 0.3 })
    setHeadingHold(0)
    updateHelm({ port: 0.3, starboard: 0, rudder: 0, sheet: 0.8, halyard: 1 })
    expect(getHelm()).toMatchObject({ heldYaw: 0, sheet: 0.8, halyard: 1 })
    setHeadingHold(null)
    expect(getHelm()).toMatchObject({ heldYaw: null, rudder: 0, port: 0.3 })
  })

  it.each(['port', 'starboard', 'rudder'] as const)('hands over immediately when %s moves', (control) => {
    setHeadingHold(1)
    updateHelm({ [control]: -0.2 })
    expect(getHelm()).toMatchObject({ heldYaw: null, [control]: -0.2 })
  })

  it('releases on grabbing the wheel at centre or starting a new outing', () => {
    setHeadingHold(1)
    setControlDrag('rudder', true)
    expect(getHelm().heldYaw).toBeNull()
    setControlDrag('rudder', false)
    setHeadingHold(2)
    resetHelm()
    expect(getHelm().heldYaw).toBeNull()
  })

  it('uses the short turn across north and reverses the blade in astern wash', () => {
    const pose = { ...stopped, yaw: -179 * DEG }
    setHeadingHold(179 * DEG)
    expect(formatHeading(pose.yaw)).toBe('359°')
    expect(formatHeading(179 * DEG)).toBe('001°')
    for (const throttle of [1, -1]) {
      const drive = { ...getHelm(), port: throttle, starboard: throttle }
      const body = { ...pose }
      const rudder = stepMotion(body, drive, 0.05)
      expect(rudder * throttle).toBeGreaterThan(0)
      expect(Math.abs(rudder)).toBeLessThanOrEqual(1)
      expect(body.yawRate).toBeLessThan(0)
      for (let i = 0; i < 400; i++) stepMotion(body, drive, 0.05)
      expect(body.yaw).toBeCloseTo(-181 * DEG, 3)
    }
  })

  it('damps an existing turn under sail and counters weather helm without changing the controls', () => {
    const pose = { ...stopped, speed: 5, yawRate: 0.02 }
    const wind = { blowYaw: -Math.PI / 2, speed: 8 }
    const sail = { hoist: 1, sheet: 0.35, jibHoist: 0, jibPort: 0, jibStarboard: 0, spinHoist: 0 }
    setHeadingHold(pose.yaw)
    const drive = getHelm()
    expect(stepMotion(pose, drive, 0.05, { sail, wind })).toBeGreaterThan(0)
    expect(pose.yaw).toBeGreaterThan(0)
    let rudder = 0
    for (let i = 0; i < 600; i++) rudder = stepMotion(pose, drive, 0.05, { sail, wind })
    expect(pose.yaw).toBeCloseTo(0, 3)
    expect(Math.abs(rudder)).toBeGreaterThan(0.001)
    expect(getHelm()).toMatchObject({ heldYaw: 0, rudder: 0, port: 0, starboard: 0 })
  })

  it('cannot turn a stopped hull without water flowing over the rudder', () => {
    const pose = { ...stopped }
    setHeadingHold(1)
    expect(stepMotion(pose, getHelm(), 0.05)).toBe(0)
    expect(pose).toEqual(stopped)
  })
})
