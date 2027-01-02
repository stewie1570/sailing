import { describe, expect, it } from 'vitest'
import { integrate, type DockContact } from '../scene/boat/physics'
import { readRig } from '../scene/boat/sail'
import type { VesselKind } from '../scene/boat/vessel'
import { waveMotion } from '../scene/boat/waves'
import { MS_TO_KN } from '../scene/boat/wind'
import { bowSlap, impactGate, sailFlutter } from './hull'

describe('sail sounds', () => {
  function rig() {
    return readRig({ yaw: 0, speed: 0, sway: 0 }, { blowYaw: Math.PI, speed: 12 })
  }

  it('ignores furled and drawing sails even with a collapsed spinnaker', () => {
    const trim = rig()
    trim.spin.luff = 1
    trim.spin.hoist = 0.02
    trim.main.hoist = trim.jib.hoist = 1
    trim.jib.luff = 0
    expect(sailFlutter(trim, 0)).toBe(0)
  })

  it('follows each sail and scales flutter with exposed cloth and apparent wind', () => {
    const trim = rig()
    trim.main.hoist = 0.5
    expect(sailFlutter(trim, 1)).toBeCloseTo(0.5)
    trim.jib.hoist = 1
    trim.jib.luff = 0.3
    expect(sailFlutter(trim, 0)).toBeCloseTo(0.3)
    trim.jib.hoist = 0
    trim.spin.hoist = trim.spin.luff = 1
    expect(sailFlutter(trim, 0)).toBe(1)
    trim.main.aws = 3
    expect(sailFlutter(trim, 0)).toBe(0.5)
    trim.main.aws = 0
    expect(sailFlutter(trim, 1)).toBe(0)
  })
})

describe('hull sounds', () => {
  it('plays once when the bow rises out of a trough, ignoring pauses and respawns', () => {
    const sample = bowSlap('motor')
    expect(sample(0, { heave: 0, pitch: 0 })).toBe(0)
    expect(sample(0.1, { heave: 0, pitch: 0.02 })).toBe(0)
    expect(sample(0.2, { heave: 0.01, pitch: 0.02 })).toBeGreaterThan(0)
    expect(sample(0.3, { heave: 0.02, pitch: 0.02 })).toBe(0)
    sample(0.4, { heave: -0.1, pitch: 0 })
    expect(sample(2, { heave: 0, pitch: 0 })).toBe(0)
    sample(2.1, { heave: -0.1, pitch: 0 })
    sample(2.2)
    expect(sample(2.3, { heave: 0.1, pitch: 0 })).toBe(0)
  })

  it('emphasizes the small motorboat in the same head sea and stays quiet in calm water', () => {
    function strength(kind: VesselKind, wind = 18) {
      const sample = bowSlap(kind)
      let total = 0
      for (let i = 0; i < 900; i++) {
        const time = i / 15
        const pose = { x: 50, z: time * 6, yaw: 0, speed: 6, sway: 0 }
        const wave = waveMotion(kind, pose, time, { speed: wind / MS_TO_KN, blowYaw: Math.PI }, 12)
        total += sample(time, wave)
      }
      return total
    }
    expect(strength('motor', 0)).toBe(0)
    expect(strength('motor')).toBeGreaterThan(1)
    expect(strength('motor')).toBeGreaterThan(strength('sail'))
    expect(strength('sail')).toBeGreaterThan(strength('ferry'))
  })

  it('suppresses settling and sustained contact, then allows a louder new strike', () => {
    const impact = impactGate()
    expect(impact(0, 0.05)).toBe(0)
    const tap = impact(0.1, 0.2)
    expect(tap).toBeGreaterThan(0)
    for (let i = 2; i < 20; i++) expect(impact(i / 10, 0.2)).toBe(0)
    expect(impact(2.5, 3)).toBeGreaterThan(tap)
  })

  it('reports only resolved closing speed, excluding along-wall motion and clearance probes', () => {
    const wall = (_x: number, z: number) => z >= 0
    const dock: DockContact = { radius: 4, inertiaPerMass: 6, elastic: false, obstacle: () => wall }
    for (const speed of [0.3, 4]) {
      const pose = { x: 0, z: -0.01, yaw: 0, speed, sway: 1, yawRate: 0 }
      const hits: number[] = []
      integrate(pose, 0.05, wall, (p, dt) => {
        p.z += p.speed * dt
        p.x += p.sway * dt
      }, undefined, dock, closing => hits.push(closing))
      expect(hits).toHaveLength(1)
      expect(hits[0]).toBeCloseTo(speed)
    }
  })
})
