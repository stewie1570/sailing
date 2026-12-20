import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { RUDDER_LOCK } from './dynamics'
import { POD_Z } from './ferryDynamics'
import { MOTOR_Z } from './motorDynamics'
import { createEngineWash, createWashBatch, PROP_Z } from './wash'
import { createHullWake, createWakeBatch } from '../hullWake'

const pose = { x: 0, z: 0, yaw: 0, speed: 0, sway: 0 }

describe('propeller turbulence', () => {
  it('can churn water while stationary and leave only hull waves when coasting', () => {
    const hull = createHullWake('sail')
    const batch = createWakeBatch()
    batch.fleet.add(hull)
    const camera = new Vector3(0, 4, -12)
    const { uJetCount, uWakeCount } = batch.uniforms
    hull.wash.screws(pose, 1, 1, 0.02, 0)
    hull.update(pose, 1, false)
    batch.update(camera)
    expect(uJetCount.value).toBe(1)
    expect(uWakeCount.value).toBe(0)
    hull.wash.screws(pose, 2, 0, 0, 0)
    hull.update({ ...pose, speed: 5 }, 2, false)
    batch.update(camera)
    expect(uJetCount.value).toBe(0)
    expect(uWakeCount.value).toBe(1)
  })

  it('clears both effects on docking or sinking, including a previously powered hull', () => {
    const hull = createHullWake('sail')
    const moving = { ...pose, speed: 4 }
    hull.wash.screws(moving, 1, 1, 1, 0)
    hull.update(moving, 1, false)
    expect(hull.strength).toBeGreaterThan(0)
    expect(hull.wash.jets.every(j => j.shape.z > 0)).toBe(true)
    hull.update(moving, 2, true)
    expect(hull.strength).toBe(0)
    expect(hull.wash.jets.every(j => j.shape.z === 0)).toBe(true)
  })

  it('carries bubbles farther and faster with the passing water', () => {
    const wash = createEngineWash()
    wash.outboard(pose, 0, 1, 0)
    const { shape } = wash.jets[0]
    const inverseLength = shape.x
    wash.outboard({ ...pose, speed: 12 }, 0.1, 1, 0)
    expect(shape.x).toBeLessThan(inverseLength)
    expect(shape.w).toBeCloseTo((3.4 + 12) * 0.1)
  })

  it('steers ahead flow at the rudder and sends a backing screw forward on its own side', () => {
    const wash = createEngineWash()
    wash.screws(pose, 1, 1, -0.5, 1)
    const [port, starboard] = wash.jets
    expect(port.frame.x).toBeGreaterThan(0)
    expect(port.frame.z).toBeCloseTo(-Math.sin(RUDDER_LOCK))
    expect(port.frame.w).toBeLessThan(0)
    expect(starboard.frame.x).toBeLessThan(0)
    expect(starboard.frame.z).toBeLessThan(0)
    expect(starboard.frame.w).toBeGreaterThan(0)
    expect(starboard.shape.z).toBe(0.5)
    expect(starboard.shape.x).toBeGreaterThan(port.shape.x)
    wash.screws(pose, 2, NaN, -0.02, Infinity)
    expect(port.shape.z).toBe(0)
    expect(starboard.shape.z).toBe(0)
  })

  it('rotates the jet with the outboard and reverses direction at the same hub', () => {
    const wash = createEngineWash()
    const turned = { ...pose, yaw: Math.PI / 2 }
    wash.outboard(turned, 30000, 1, 1)
    const { frame, shape } = wash.jets[0]
    const ahead = frame.clone()
    expect(ahead.x).toBeCloseTo(MOTOR_Z + PROP_Z * Math.cos(RUDDER_LOCK))
    expect(ahead.w).toBeCloseTo(Math.sin(RUDDER_LOCK))
    const phase = shape.w
    wash.outboard(turned, 30000.01, -0.5, 1)
    expect(frame.x).toBeCloseTo(ahead.x)
    expect(frame.y).toBeCloseTo(ahead.y)
    expect(frame.z).toBeCloseTo(-ahead.z)
    expect(frame.w).toBeCloseTo(-ahead.w)
    expect(shape.w - phase).toBeCloseTo(0.02)
  })

  it('sends the two pod jets opposite their independent thrust vectors', () => {
    const wash = createEngineWash()
    wash.pods(pose, 1, Math.PI / 2, 1, Math.PI / 2, -1)
    const [bow, stern] = wash.jets
    expect(bow.frame.y).toBeCloseTo(POD_Z)
    expect(stern.frame.y).toBeCloseTo(-POD_Z)
    expect(bow.frame.z).toBeCloseTo(-1)
    expect(stern.frame.z).toBeCloseTo(1)
  })

  it('packs the nearest active jets first and drops stale, hidden and faraway engines', () => {
    const batch = createWashBatch()
    const fleet = new Set([30, 15, 80, 5].map(x => {
      const wash = createEngineWash()
      wash.outboard({ ...pose, x }, 1, 1, 0)
      return { wash }
    }))
    const camera = new Vector3()
    batch.update(fleet, camera)
    expect(batch.uniforms.uJetCount.value).toBe(3)
    expect(batch.uniforms.uJetFrames.value.slice(0, 3).map(v => v.x)).toEqual([5, 15, 30])
    for (const { wash } of fleet) wash.hide()
    batch.update(fleet, camera)
    expect(batch.uniforms.uJetCount.value).toBe(0)
  })
})
