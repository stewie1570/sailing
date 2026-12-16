import { describe, expect, it } from 'vitest'
import { MOTOR_Z, outboardForces, stepMotor } from './motorDynamics'
import type { Pose } from './physics'

const still: Pose = { x: 0, z: 0, yaw: 0, speed: 0, sway: 0, yawRate: 0 }

function run(speed: number, throttle: number, steering: number, seconds = 2, hz = 60) {
  const pose = { ...still, speed }
  for (let i = 0; i < seconds * hz; i++) stepMotor(pose, throttle, steering, 1 / hz)
  return pose
}

describe('single outboard in flat water', () => {
  it('has no helm at rest in neutral and very little at a knot', () => {
    expect(run(0, 0, 1)).toEqual(still)
    const slow = run(0.51, 0, 1)
    expect(slow.yaw).toBeLessThan(0)
    expect(Math.abs(slow.yaw)).toBeLessThan(0.005)
  })

  it('vectors thrust at the transom even before gathering way', () => {
    const force = outboardForces(still, 0.5, 1)
    expect(force.sway).toBeGreaterThan(0)
    expect(force.yaw).toBeCloseTo(MOTOR_Z * force.sway)
    expect(Math.hypot(force.surge, force.sway)).toBeCloseTo(outboardForces(still, 0.5, 0).surge)
    const ahead = run(0, 0.25, 1)
    expect(ahead.yaw).toBeLessThan(-0.06)
    expect(run(0, 0.25, -1).yaw).toBeCloseTo(-ahead.yaw)
    expect(run(0, -0.25, 1).yaw).toBeGreaterThan(0)
    expect(run(0, 1, 0).yaw).toBe(0)
  })

  it('retains steering on a fast coast and loses it continuously with speed', () => {
    const moment = (speed: number) => outboardForces({ ...still, speed }, 0, 0.6).yaw
    expect(moment(10)).toBeCloseTo(4 * moment(5))
    expect(moment(-5)).toBeCloseTo(-moment(5))
    const coast = run(10, 0, 1)
    expect(coast.yaw).toBeLessThan(-0.15)
    expect(coast.speed).toBeLessThan(run(10, 0, 0).speed)
    expect(Math.abs(run(10, 0, 1, 12).yawRate)).toBeLessThan(Math.abs(coast.yawRate))
  })

  it('uses local water velocity and cannot inject energy in neutral', () => {
    for (const speed of [-4, 0, 15]) {
      for (const steering of [-1, 0, 0.5, 1]) {
        const pose = { ...still, speed, sway: 0.4, yawRate: -0.3 }
        const force = outboardForces(pose, 0, steering)
        expect(force.surge * speed + force.sway * pose.sway + force.yaw * pose.yawRate).toBeLessThanOrEqual(0)
      }
    }
    expect(outboardForces({ ...still, yawRate: 0.5 }, 0, 0).yaw).toBeLessThan(0)
  })

  it('approximates the single F350 sea trial on a straight run', () => {
    const mph = 0.44704
    const boat = { ...still }
    let elapsed = 0
    while (boat.speed < 20 * mph && elapsed < 15) {
      stepMotor(boat, 1, 0, 1 / 60)
      elapsed += 1 / 60
    }
    expect(Math.abs(elapsed - 6.91)).toBeLessThan(0.25)
    expect(Math.abs(run(0, 1, 0, 90).speed / mph - 60.1)).toBeLessThan(1)
  })

  it('tolerates 50 ms steps even in a hard turn at top speed', () => {
    const full = run(0, 1, 0, 60, 20)
    expect(full.speed).toBeGreaterThan(15)
    expect(full.speed).toBeLessThan(40)
    for (const throttle of [-1, 0, 1]) {
      const turn = run(full.speed, throttle, 1, 5, 20)
      const fine = run(full.speed, throttle, 1, 5, 60)
      expect(Math.abs(turn.yaw - fine.yaw)).toBeLessThan(0.06)
      expect(Math.abs(turn.speed - fine.speed)).toBeLessThan(0.3)
    }
  })
})
