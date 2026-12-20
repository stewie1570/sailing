import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { MS_TO_KN } from './boat/wind'
import { createHullWake, createWakeBatch, createWakeMap, wakeSpread } from './hullWake'

const pose = { x: 5, z: 10, yaw: 0, speed: 5, sway: 0 }

describe('hull waves', () => {
  it('keeps the Kelvin angle at moderate speeds and narrows the dominant crests at planing speeds', () => {
    const degrees = (speed: number, length: number) => Math.atan(wakeSpread(speed, length)) * 180 / Math.PI
    expect(degrees(5, 12)).toBeCloseTo(19.47, 2)
    expect(degrees(8, 40)).toBeCloseTo(19.47, 2)
    expect(degrees(16, 6.8)).toBeCloseTo(5.8, 1)
    expect(degrees(25, 6.8)).toBeLessThan(degrees(16, 6.8))
  })

  it('builds with way on, including at low sailing speeds, without any engine command', () => {
    const wake = createHullWake('sail')
    wake.update({ ...pose, speed: 2 / MS_TO_KN }, 0, false)
    const { strength, reach } = wake
    expect(strength).toBeGreaterThan(0)
    wake.update(pose, 1, false)
    expect(wake.strength).toBeGreaterThan(strength)
    expect(wake.reach).toBeGreaterThan(reach)
    wake.update({ ...pose, speed: 25 }, 2, false)
    expect(wake.strength).toBe(1)
    expect(wake.reach).toBe(1)
  })

  it('keeps the stern quiet at rest and astern, except on the double-ended ferry', () => {
    for (const kind of ['sail', 'motor'] as const) {
      const wake = createHullWake(kind)
      for (const speed of [0, 0.1, -4, NaN, Infinity]) {
        wake.update({ ...pose, speed }, 1, false)
        expect(wake.strength).toBe(0)
      }
    }
    const ferry = createHullWake('ferry')
    ferry.update({ ...pose, speed: -5 }, 1, false)
    expect(ferry.strength).toBe(1)
    expect(ferry.yaw).toBeCloseTo(Math.PI)
  })

  it('curves along the path just sailed, even across the yaw wrap', () => {
    const wake = createHullWake('motor')
    wake.update({ ...pose, yaw: Math.PI - 0.01 }, 1, false)
    wake.update({ ...pose, yaw: -Math.PI + 0.01 }, 1.1, false)
    expect(wake.bend).toBeGreaterThan(0)
    wake.update({ ...pose, yaw: -Math.PI - 0.04 }, 1.2, false)
    expect(wake.bend).toBeLessThan(0)
    wake.hide()
    wake.update(pose, 1.3, false)
    expect(wake.bend).toBe(0)
  })

  it('keeps the nearest moving hull first and drops stale, moored and distant hulls', () => {
    const batch = createWakeBatch()
    const sail = createHullWake('sail'), ferry = createHullWake('ferry')
    batch.fleet.add(sail)
    batch.fleet.add(ferry)
    sail.update({ ...pose, x: 30 }, 1, false)
    ferry.update(pose, 1, false)
    const camera = new Vector3(0, 5, 0)
    batch.update(camera)
    const { uWakeCount, uWakeFrames } = batch.uniforms
    expect(uWakeCount.value).toBe(2)
    expect(uWakeFrames.value[0].x).toBe(5)
    expect(uWakeFrames.value[1].x).toBe(30)
    ferry.hide()
    batch.update(camera)
    expect(uWakeCount.value).toBe(1)
    expect(uWakeFrames.value[0].x).toBe(30)
    sail.update(pose, 2, true)
    batch.update(camera)
    expect(uWakeCount.value).toBe(0)
    sail.update(pose, 3, false)
    batch.update(new Vector3(0, 110, 0))
    expect(uWakeCount.value).toBe(0)
  })

  it('packs both crests, troughs and smooth displacement into one bounded texture', () => {
    const map = createWakeMap()
    const { width, height } = map.image
    const data = map.image.data!
    expect(data.byteLength).toBeLessThanOrEqual(300 * 1024)
    for (const kind of ['sail', 'motor', 'ferry'] as const) {
      const { profile } = createHullWake(kind)
      const row = profile.row * height / 3
      const start = (z: number) => 4 * width * (row + 8 + Math.round((profile.bow - z) / (0.18 * profile.scale)))
      for (const z of [profile.bow, profile.stern]) {
        const offset = start(z - profile.scale)
        const stripe = data.slice(offset, offset + 4 * width)
        const heights = stripe.filter((_, i) => i % 4 === 2)
        const displacement = stripe.filter((_, i) => i % 4 === 3)
        expect(Math.max(...heights)).toBeGreaterThan(128 + 40)
        expect(Math.min(...heights)).toBeLessThan(128 - 6)
        expect(Math.max(...displacement)).toBeGreaterThan(128 + 14)
        expect(Math.max(...displacement)).toBeLessThan(Math.max(...heights))
      }
      // Clamp and linear filtering must never pull in the next vessel's bow.
      for (const y of [row, row + height / 3 - 1]) {
        expect(data.slice(y * width * 4, (y + 1) * width * 4).every(v => v === 128)).toBe(true)
      }
    }
    map.dispose()
  })
})
