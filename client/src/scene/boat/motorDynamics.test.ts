import { describe, expect, it } from 'vitest'
import { createOutboard, MOTOR_Z, OUTBOARD_LOCK, outboardForces, stepMotor } from './motorDynamics'
import type { Pose } from './physics'
import { MOTOR_LOA } from './vessel'

const still: Pose = { x: 0, z: 0, yaw: 0, speed: 0, sway: 0, yawRate: 0 }

function run(speed: number, throttle: number, steering: number, seconds = 2, hz = 60) {
  const pose = { ...still, speed }
  const motor = createOutboard()
  for (let i = 0; i < seconds * hz; i++) stepMotor(pose, motor, throttle, steering, 1 / hz)
  return pose
}

describe('single outboard', () => {
  it('swings the leg nearly athwartships at full helm', () => {
    expect(OUTBOARD_LOCK).toBeGreaterThan(70 * Math.PI / 180)
    expect(OUTBOARD_LOCK).toBeLessThan(Math.PI / 2)
    const force = outboardForces(still, 0.5, 1)
    expect(Math.abs(force.sway)).toBeGreaterThan(Math.abs(force.surge) * 3)
  })

  it('takes time to swing the leg and build thrust, even with an instant lever movement', () => {
    const motor = createOutboard()
    const boat = { ...still }
    stepMotor(boat, motor, 1, 1, 0.05)
    expect(motor.steering).toBeGreaterThan(0)
    expect(motor.steering).toBeLessThan(0.1)
    expect(motor.rpm).toBeGreaterThan(0)
    expect(motor.rpm).toBeLessThan(0.1)
    for (let i = 0; i < 60; i++) stepMotor(boat, motor, 1, 1, 0.05)
    expect(motor.steering).toBe(1)
    expect(motor.rpm).toBeGreaterThan(0.95)
    const { speed, sway, yawRate } = boat
    const way = Math.hypot(speed, sway)
    stepMotor(boat, motor, 0, 0, 0.05)
    expect(motor.rpm).toBe(0)
    expect(Math.hypot(boat.speed, boat.sway)).toBeGreaterThan(way * 0.9)
    expect(Math.hypot(boat.speed, boat.sway)).toBeLessThan(way)
    expect(Math.abs(boat.yawRate)).toBeGreaterThan(Math.abs(yawRate) * 0.9)
  })

  it('disengages before building reverse thrust without reversing the boat instantly', () => {
    const motor = createOutboard()
    const boat = { ...still }
    for (let i = 0; i < 60; i++) stepMotor(boat, motor, 1, 0, 0.05)
    stepMotor(boat, motor, -1, 0, 0.05)
    expect(motor.rpm).toBeLessThan(0)
    expect(motor.rpm).toBeGreaterThan(-0.1)
    expect(boat.speed).toBeGreaterThan(0)
    for (let i = 0; i < 160; i++) stepMotor(boat, motor, -1, 0, 0.05)
    expect(boat.speed).toBeLessThan(0)
  })

  it('carries way in neutral through a docking approach, then slows without a hard stop', () => {
    const coast = run(2, 0, 0, 10)
    expect(coast.z).toBeGreaterThan(12)
    expect(coast.speed).toBeGreaterThan(0.7)
    expect(coast.speed).toBeLessThan(1.1)
    expect(run(2, 0, 0, 90).speed).toBeLessThan(0.1)
  })

  it('keeps the initial helm response but checks a fast stern swing at docking speed', () => {
    for (const hz of [20, 60]) {
      for (const steering of [-1, 1]) {
        const boat = { ...still }
        const motor = { ...createOutboard(), steering }
        const degrees = () => -steering * boat.yaw * 180 / Math.PI
        const burst = (throttle: number, seconds: number) => {
          for (let i = 0; i < seconds * hz; i++) stepMotor(boat, motor, throttle, steering, 1 / hz)
        }
        burst(0.5, 1)
        expect(degrees()).toBeGreaterThan(1.1)
        burst(0.5, 2)
        const turn = degrees()
        expect(turn).toBeGreaterThan(19)
        expect(turn).toBeLessThan(22)
        burst(0, 3)
        expect(degrees() - turn).toBeGreaterThan(20)
        expect(degrees() - turn).toBeLessThan(27)
      }
    }
  })

  it('carries a turn into neutral with the wheel centred, then settles', () => {
    for (const hz of [20, 60]) {
      for (const steering of [-1, 1]) {
        const boat = { ...still }
        const motor = { ...createOutboard(), steering }
        // Full lock turns the boat more than it drives it ahead.
        for (let i = 0; i < 4 * hz; i++) stepMotor(boat, motor, 0.5, steering, 1 / hz)
        const { yaw, yawRate } = boat
        for (let i = 0; i < 3 * hz; i++) stepMotor(boat, motor, 0, 0, 1 / hz)
        expect(motor.rpm).toBe(0)
        expect(motor.steering).toBe(0)
        expect(boat.yawRate / yawRate).toBeGreaterThan(0.30)
        expect(boat.yawRate / yawRate).toBeLessThan(0.36)
        expect(-steering * (boat.yaw - yaw)).toBeGreaterThan(15 * Math.PI / 180)
        for (let i = 0; i < 17 * hz; i++) stepMotor(boat, motor, 0, 0, 1 / hz)
        expect(Math.abs(boat.yawRate)).toBeLessThan(0.005)
        expect(Math.abs(boat.yaw - yaw)).toBeLessThan(70 * Math.PI / 180)
      }
    }
  })

  it('drifts and turns in a beam wind, and still feels wind and swell with way on', () => {
    function drift(speed: number, windSpeed: number, blowYaw: number, waves = false) {
      const motor = createOutboard()
      const boat = { ...still, speed }
      for (let i = 0; i < 300; i++) {
        stepMotor(boat, motor, 0, 0, 1 / 60, {
          wind: { speed: windSpeed, blowYaw }, time: waves ? i / 60 : undefined,
        })
      }
      return boat
    }
    const beam = drift(0, 9, Math.PI / 2)
    expect(beam.x).toBeGreaterThan(0.75)
    expect(beam.yaw).toBeGreaterThan(0.04)
    expect(drift(0, 9, -Math.PI / 2).x).toBeCloseTo(-beam.x)
    expect(drift(10, 9, Math.PI / 2).x).toBeGreaterThan(0.3)
    expect(drift(10, 9, 0).speed - drift(10, 9, Math.PI).speed).toBeGreaterThan(0.6)
    expect(Math.abs(drift(0, 0, 0, true).z)).toBeGreaterThan(0.1)
    expect(Math.abs(drift(10, 0, 0, true).z - drift(10, 0, 0).z)).toBeGreaterThan(0.1)
  })

  it('has no helm at rest in neutral and very little at a knot', () => {
    expect(run(0, 0, 1)).toEqual(still)
    const slow = run(0.51, 0, 1)
    expect(slow.yaw).toBeLessThan(0)
    expect(Math.abs(slow.yaw)).toBeLessThan(0.005)
  })

  it('responds to half helm at a knot and keeps turning under sustained reverse', () => {
    const degree = Math.PI / 180
    for (const hz of [20, 60]) {
      for (const side of [-1, 1]) {
        const ahead = run(0.51, 0.25, side * 0.5, 3, hz)
        const astern = run(-0.51, -0.25, side * 0.5, 3, hz)
        expect(-side * ahead.yaw).toBeGreaterThan(2.2 * degree)
        expect(side * astern.yaw).toBeGreaterThan(0.85 * degree)
        expect(side * run(0, -0.5, side, 8, hz).yaw).toBeGreaterThan(26 * degree)
      }
    }
  })

  it('redirects thrust at docking speed and returns to the leg angle at speed', () => {
    for (const throttle of [-0.5, 0.5]) {
      for (const speed of [0, 0.75, 1.5, 5]) {
        const pose = { ...still, speed }
        const idle = outboardForces(pose, 0, 1)
        const drive = outboardForces(pose, throttle, 1)
        const surge = drive.surge - idle.surge
        const sway = drive.sway - idle.sway
        expect(Math.hypot(surge, sway)).toBeCloseTo(Math.abs(outboardForces(pose, throttle, 0).surge))
        if (speed < 1.5) expect(sway / surge).toBeGreaterThan(Math.tan(OUTBOARD_LOCK))
        else expect(sway / surge).toBeCloseTo(Math.tan(OUTBOARD_LOCK))
      }
    }
  })

  it('vectors thrust at the transom even before gathering way', () => {
    const force = outboardForces(still, 0.5, 1)
    expect(force.sway).toBeGreaterThan(0)
    expect(force.yaw).toBeCloseTo(MOTOR_Z * force.sway)
    expect(Math.hypot(force.surge, force.sway)).toBeCloseTo(outboardForces(still, 0.5, 0).surge)
    const ahead = run(0, 0.25, 1)
    // About two degrees in the first two seconds, with the helm initially centred.
    expect(ahead.yaw).toBeLessThan(-0.017)
    expect(ahead.yaw).toBeGreaterThan(-0.05)
    expect(run(0, 0.25, -1).yaw).toBeCloseTo(-ahead.yaw)
    expect(run(0, -0.25, 1).yaw).toBeGreaterThan(0)
    expect(run(0, 1, 0).yaw).toBe(0)
  })

  it('pulls the stern alongside with little bow swing through a reverse burst and coast', () => {
    for (const hz of [20, 60]) {
      for (const steering of [-1, 1]) {
        const boat = { ...still }
        const motor = { ...createOutboard(), steering }
        // Dock parallel to the hull. Measure both ends across the dock face.
        const across = (z: number) => steering * (boat.x + z * Math.sin(boat.yaw))
        for (let i = 0; i < 3 * hz; i++) stepMotor(boat, motor, -0.5, steering, 1 / hz)
        expect(across(-MOTOR_LOA / 2)).toBeLessThan(-0.55)
        expect(across(MOTOR_LOA / 2)).toBeGreaterThan(0)
        expect(across(MOTOR_LOA / 2)).toBeLessThan(0.09)
        // The bow can keep swinging out after the first few seconds in neutral.
        let peakSwing = 0
        for (let i = 1; i <= 10 * hz; i++) {
          stepMotor(boat, motor, 0, steering, 1 / hz)
          peakSwing = Math.max(peakSwing, Math.abs(across(MOTOR_LOA / 2)))
          if (i === 3 * hz) expect(across(-MOTOR_LOA / 2)).toBeLessThan(-1.2)
        }
        expect(peakSwing).toBeLessThan(0.8)
      }
    }
  })

  it('carries the stern in through a helm reversal in neutral, then checks headway in reverse', () => {
    const degree = Math.PI / 180
    for (const hz of [20, 60]) {
      for (const side of [-1, 1]) {
        const boat = { ...still, yaw: side * 25 * degree, speed: 0.65 }
        const motor = { ...createOutboard(), rpm: 0.3 }
        const across = (z: number) => side * (boat.x + z * Math.sin(boat.yaw))
        const leg = (seconds: number, throttle: number, helm: number) => {
          for (let i = 0; i < seconds * hz; i++) stepMotor(boat, motor, throttle, side * helm, 1 / hz)
          return { bow: across(MOTOR_LOA / 2), stern: across(-MOTOR_LOA / 2), ...boat }
        }
        const away = leg(2, 0.3, 0.65)
        const coast = leg(1.25, 0, -0.55)
        expect(motor.rpm).toBe(0)
        expect(motor.steering).toBe(-0.55 * side)
        expect(side * coast.yawRate).toBeLessThan(0)
        expect(coast.stern - away.stern).toBeGreaterThan(0.6)
        expect(coast.bow).toBeGreaterThan(away.bow)

        const reverse = leg(2.5, -0.65, -0.55)
        expect(reverse.speed).toBeGreaterThan(0)
        expect(reverse.speed).toBeLessThan(coast.speed / 2)
        expect(reverse.stern - coast.stern).toBeGreaterThan(1.1)
        const settle = leg(3, 0, 0)
        expect(motor.rpm).toBe(0)
        expect(settle.stern - reverse.stern).toBeGreaterThan(1)
        expect(Math.abs(settle.bow - reverse.bow)).toBeLessThan(0.1)
        expect(Math.abs(settle.yaw)).toBeLessThan(2 * degree)
      }
    }
  })

  it('retains steering on a fast coast and loses it continuously with speed', () => {
    const moment = (speed: number) => outboardForces({ ...still, speed }, 0, 0.6).yaw
    expect(moment(10)).toBeCloseTo(4 * moment(5))
    expect(moment(-5)).toBeCloseTo(-moment(5))
    const coast = run(10, 0, 1)
    expect(coast.yaw).toBeLessThan(-0.1)
    expect(coast.yaw).toBeGreaterThan(-0.18)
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
    const motor = createOutboard()
    let elapsed = 0
    while (boat.speed < 20 * mph && elapsed < 15) {
      stepMotor(boat, motor, 1, 0, 1 / 60)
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
