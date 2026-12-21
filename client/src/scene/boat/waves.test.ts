import { describe, expect, it } from 'vitest'
import { sailResponse } from './heel'
import { swell } from './physics'
import { apparentWind } from './sail'
import type { VesselKind } from './vessel'
import { waveMotion } from './waves'
import { MS_TO_KN } from './wind'

const boat = { x: 1032, z: -345, yaw: 0, speed: 0, sway: 0 }
const beamWind = { speed: 18 / MS_TO_KN, blowYaw: Math.PI / 2 }

function ride(kind: VesselKind, wind = beamWind, speed = 0, sailDamping = 0) {
  let heave = 0, pitch = 0, roll = 0
  const samples = 2400
  for (let i = 0; i < samples; i++) {
    const time = i / 20
    const pose = { ...boat, speed, z: boat.z + speed * time }
    const wave = waveMotion(kind, pose, time, wind, 10, sailDamping)
    heave += wave.heave ** 2
    pitch += wave.pitch ** 2
    roll += wave.roll ** 2
  }
  return { heave: Math.sqrt(heave / samples), pitch: Math.sqrt(pitch / samples), roll: Math.sqrt(roll / samples) }
}

describe('motion in waves', () => {
  it('varies both the height and spacing of successive lifts in a steady beam wind', () => {
    const intervals: number[] = []
    const rises: number[] = []
    let lastPeak = 0, trough = Infinity
    let previous = 0, climbing = false
    for (let i = 0; i < 120 * 20; i++) {
      const { heave } = waveMotion('sail', boat, i / 20, beamWind, 10)
      if (climbing && heave < previous) {
        if (lastPeak) {
          intervals.push((i - lastPeak) / 20)
          rises.push(previous - trough)
        }
        lastPeak = i
        trough = previous
      }
      trough = Math.min(trough, heave)
      climbing = heave > previous
      previous = heave
    }
    // Check for several examples of each so a single outlier cannot pass.
    expect(intervals.filter(t => t < 2.7).length).toBeGreaterThan(3)
    expect(intervals.filter(t => t > 3.6).length).toBeGreaterThan(3)
    expect(rises.filter(h => h < 0.12).length).toBeGreaterThan(3)
    expect(rises.filter(h => h > 0.20).length).toBeGreaterThan(3)
  })

  it('keeps the roll rate steady on the same crossing after long sessions', () => {
    function rmsRollRate(start: number) {
      const speed = 20, hz = 60, samples = 60 * hz
      let previous = waveMotion('motor', { ...boat, speed }, start, beamWind, 10).roll
      let sum = 0
      for (let i = 1; i <= samples; i++) {
        const t = i / hz
        const pose = { ...boat, speed, z: boat.z + speed * t }
        const { roll } = waveMotion('motor', pose, start + t, beamWind, 10)
        sum += ((roll - previous) * hz) ** 2
        previous = roll
      }
      return Math.sqrt(sum / samples)
    }

    const initial = rmsRollRate(0)
    for (const minutes of [40, 60]) {
      // The starting wave phases differ, so allow some variation over a minute.
      expect(Math.abs(rmsRollRate(minutes * 60) / initial - 1)).toBeLessThan(0.1)
    }
  })

  it('steadies every hull in beam seas as it gathers speed, especially the keeled sloop', () => {
    const speed = 6 / MS_TO_KN
    const ratio = (kind: VesselKind) => ride(kind, beamWind, speed).roll / ride(kind).roll
    const motor = ratio('motor'), ferry = ratio('ferry'), sloop = ratio('sail')
    expect(motor).toBeLessThan(0.97)
    expect(ferry).toBeLessThan(0.97)
    expect(sloop).toBeLessThan(Math.min(motor, ferry))
    expect(sloop).toBeGreaterThan(0.5)
  })

  it('lets a drawing rig damp roll around a steady heel without suppressing pitch or heave', () => {
    const speed = 6 / MS_TO_KN
    const { awa, aws } = apparentWind({ ...boat, speed }, beamWind)
    const bare = ride('sail', beamWind, speed)
    const response = sailResponse(awa, aws, 1, 1, 0)
    const drawing = ride('sail', beamWind, speed, response.rollDamping)
    expect(Math.abs(response.heel)).toBeGreaterThan(10 * Math.PI / 180)
    expect(drawing.roll).toBeLessThan(0.9 * bare.roll)
    expect(drawing.roll).toBeGreaterThan(0.5 * bare.roll)
    expect(drawing.heave).toBe(bare.heave)
    expect(drawing.pitch).toBe(bare.pitch)
  })

  it('follows the long swell under both ends and rails with no wind chop in calm air', () => {
    const pose = { ...boat, yaw: Math.PI / 2 }
    const wave = waveMotion('motor', pose, 3, { speed: 0, blowYaw: 0 }, 10)
    const { x, z } = pose
    expect(wave.heave).toBe(0)
    expect(Math.tan(wave.pitch)).toBeCloseTo((swell(x - 3.4, z, 3) - swell(x + 3.4, z, 3)) / 6.8, 9)
    expect(Math.tan(wave.roll)).toBeCloseTo((swell(x, z - 1.15, 3) - swell(x, z + 1.15, 3)) / 2.3, 9)
  })

  it('uses the same lingering chop on every hull when the wind drops', () => {
    const lull = { ...beamWind, speed: 6 / MS_TO_KN, waveScale: 1 }
    for (const kind of ['motor', 'sail', 'ferry'] as const) {
      const initial = waveMotion(kind, boat, 12, beamWind, 10)
      expect(waveMotion(kind, boat, 12, lull, 10)).toEqual(initial)
      const settled = waveMotion(kind, boat, 12, { ...lull, waveScale: 0.25 }, 10)
      expect(settled.heave).toBeCloseTo(initial.heave / 4, 9)
    }
  })

  it('rocks all three hulls, with progressively less motion as the waterline grows', () => {
    const [motor, sail, ferry] = (['motor', 'sail', 'ferry'] as const).map(kind =>
      ride(kind, { ...beamWind, blowYaw: Math.PI / 4 }))
    for (const axis of ['heave', 'pitch', 'roll'] as const) {
      expect(motor[axis]).toBeGreaterThan(sail[axis])
      expect(sail[axis]).toBeGreaterThan(ferry[axis])
      expect(ferry[axis]).toBeGreaterThan(0.001)
    }
  })

  it('pitches into waves, rolls in a beam sea and damps rapid encounters at speed', () => {
    const headWind = { ...beamWind, blowYaw: Math.PI }
    const head = ride('motor', headWind)
    const beam = ride('motor')
    expect(head.pitch).toBeGreaterThan(2 * head.roll)
    expect(beam.roll).toBeGreaterThan(2 * beam.pitch)
    expect(ride('motor', headWind, 26).pitch).toBeLessThan(head.pitch / 2)
    expect(ride('motor', { ...beamWind, speed: 6 / MS_TO_KN }).roll).toBeLessThan(beam.roll / 2)
  })

  it('reduces chop in shallow water and keeps phases continuous when the wind veers far from the origin', () => {
    const distant = { ...boat, x: -4520, z: 3535 }
    const wave = waveMotion('motor', distant, 123, beamWind, 10)
    const shallow = waveMotion('motor', distant, 123, beamWind, 0.5)
    expect(Math.abs(shallow.heave)).toBeLessThan(Math.abs(wave.heave) / 2)
    const shifted = waveMotion('motor', distant, 123, { ...beamWind, blowYaw: beamWind.blowYaw + 0.001 }, 10)
    expect(Math.abs(wave.heave - shifted.heave)).toBeLessThan(0.001)
    expect(Math.abs(wave.roll - shifted.roll)).toBeLessThan(0.001)
  })
})
