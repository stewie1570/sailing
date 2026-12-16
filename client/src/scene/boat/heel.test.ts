import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { stepMotion, type Drive } from './dynamics'
import {
  apparentWind,
  luffAmount,
  readRig,
  resetSail,
  stepHoist,
  stepJibHoist,
  stepSpinHoist,
  windOffStern,
  type Air,
  type SailCommand,
} from './sail'
import { MS_TO_KN } from './wind'
import { HEEL_MAX, heelTarget, heelingShare, sailResponse, stepHeel } from './heel'

const deg = (d: number) => (d * Math.PI) / 180

/** True wind at `trueFromBow` degrees off the bow, for a hull heading +z. */
function breeze(trueFromBow: number, kn: number): Air {
  return { blowYaw: windOffStern(deg(trueFromBow)), speed: kn / MS_TO_KN }
}

describe('heeling share', () => {
  it('peaks on a close reach and stays high through a beam reach', () => {
    const closeHauled = heelingShare(deg(35))
    const closeReach = heelingShare(deg(60))
    const beam = heelingShare(deg(90))
    const broad = heelingShare(deg(130))
    const run = heelingShare(deg(175))

    expect(closeReach).toBeGreaterThan(closeHauled)
    expect(closeReach).toBeGreaterThan(beam)
    expect(beam).toBeGreaterThan(0.8)
    expect(closeHauled).toBeGreaterThan(0.75)
    expect(beam).toBeGreaterThan(broad)
    expect(heelingShare(deg(150))).toBeLessThan(0.2)
    expect(run).toBe(0)
    expect(heelingShare(0)).toBe(0)
  })

  it('stands up when she is pinched inside the groove', () => {
    expect(heelingShare(deg(20))).toBeLessThan(heelingShare(deg(35)) * 0.45)
  })
})

describe('heel angle', () => {
  const reach = deg(60)

  it('lays the starboard rail down when the breeze is from port', () => {
    expect(heelTarget(reach, 11, 1, 1, 0)).toBeGreaterThan(0)
    expect(heelTarget(-reach, 11, 1, 1, 0)).toBeLessThan(0)
    expect(heelTarget(-reach, 11, 1, 1, 0)).toBeCloseTo(-heelTarget(reach, 11, 1, 1, 0), 8)
  })

  it('is a clear lean in a fresh breeze and firms up short of the keel angle in a gale', () => {
    const fresh = Math.abs(heelTarget(reach, 11, 1, 1, 0))
    const gale = Math.abs(heelTarget(reach, 16, 1, 1, 0))
    const harder = Math.abs(heelTarget(reach, 30, 1, 1, 0))
    // A quarter more keel. A fresh reach is about 16°. More wind always adds
    // a little, and the angle approaches 24° without landing on a cutoff.
    expect(fresh * (180 / Math.PI)).toBeCloseTo(16, 0)
    expect(gale).toBeGreaterThan(fresh)
    expect(gale * (180 / Math.PI)).toBeCloseTo(20, 0)
    expect(harder).toBeGreaterThan(gale)
    expect(harder).toBeLessThan(HEEL_MAX)
    expect(Math.abs(heelTarget(deg(43), 16.5, 1, 1, 0)) * (180 / Math.PI)).toBeCloseTo(20, 0)
  })

  it('is only a whisper in light air and with the sails off', () => {
    expect(Math.abs(heelTarget(reach, 5, 1, 1, 0))).toBeLessThan(deg(8))
    expect(Math.abs(heelTarget(reach, 5, 1, 1, 0))).toBeGreaterThan(deg(2))
    const bare = Math.abs(heelTarget(deg(90), 14, 0, 0, 0))
    expect(bare).toBeGreaterThan(deg(1))
    expect(bare).toBeLessThan(deg(6))
    expect(heelTarget(reach, 0, 1, 1, 0)).toBe(0)
  })

  it('stands up when the cloth is luffing or furled, and heels less on main alone', () => {
    const drawing = Math.abs(heelTarget(reach, 11, 1, 1, 0))
    const luffing = Math.abs(heelTarget(reach, 11, 0.08, 0.08, 0))
    const main = Math.abs(heelTarget(reach, 11, 1, 0, 0))
    expect(luffing).toBeLessThan(drawing * 0.25)
    expect(main).toBeGreaterThan(drawing * 0.5)
    expect(main).toBeLessThan(drawing * 0.9)
  })

  it('heels on a close reach and a beam reach, and stands up on a run', () => {
    // Boat speeds a heavy cruiser might make in 18 knots of true wind.
    const cases = [
      { name: 'close-hauled', twa: 42, boatKn: 6.2 },
      { name: 'close reach', twa: 62, boatKn: 7.4 },
      { name: 'beam reach', twa: 90, boatKn: 7.6 },
      { name: 'broad reach', twa: 135, boatKn: 6.6 },
      { name: 'run', twa: 175, boatKn: 5.4 },
    ]
    const heels = Object.fromEntries(cases.map((point) => {
      const pose = { yaw: 0, speed: point.boatKn / MS_TO_KN, sway: 0 }
      const aw = apparentWind(pose, breeze(point.twa, 18))
      return [point.name, Math.abs(heelTarget(aw.awa, aw.aws, 1, 1, 0))]
    }))

    expect(heels['close reach']).toBeGreaterThan(heels['close-hauled'])
    expect(heels['close reach']).toBeGreaterThan(heels['beam reach'])
    expect(heels['beam reach']).toBeGreaterThan(deg(12))
    expect(heels['close-hauled']).toBeGreaterThan(deg(12))
    expect(heels['beam reach']).toBeGreaterThan(heels['broad reach'] * 1.6)
    expect(heels.run).toBeLessThan(deg(3))
  })
})

const IDLE: Drive = { port: 0, starboard: 0, rudder: 0 }

/** Heel after the hull has gathered way with the heading held, the way a helm does. */
function sailedHeel(twaDeg: number, sheet: number, jibStarboard: number, windKn = 18, seconds = 25) {
  resetSail(0, 0, 0, 0, 0)
  const pose = { x: 0, z: 0, yaw: 0, speed: 0, sway: 0, yawRate: 0 }
  const wind = { blowYaw: windOffStern(deg(twaDeg)), speed: windKn / MS_TO_KN }
  const command: SailCommand = {
    hoist: 1,
    sheet,
    jibHoist: 1,
    jibPort: 0.05,
    jibStarboard,
    spinHoist: 0,
  }
  const dt = 0.05
  for (let i = 0; i < seconds / dt; i++) {
    stepHoist(1, dt)
    stepJibHoist(1, dt)
    stepSpinHoist(0, dt)
    stepMotion(pose, IDLE, dt, { wind, sail: command })
    pose.yaw = 0
    pose.yawRate = 0
  }
  const rig = readRig(pose, wind)
  const mainLuff = luffAmount(rig.main.aoa, rig.main.awa, rig.main.hoist)
  const heel = heelTarget(
    rig.main.awa,
    rig.main.aws,
    rig.main.hoist * (1 - mainLuff),
    rig.jib.hoist * (1 - rig.jib.luff),
    0,
  )
  return {
    heel,
    speedKn: pose.speed * MS_TO_KN,
    awa: rig.main.awa,
    awsKn: rig.main.aws * MS_TO_KN,
    mainLuff,
    jibLuff: rig.jib.luff,
    aoa: rig.main.aoa,
  }
}

describe('heel while she is sailing', () => {
  it('stays heeled on a close reach and a beam reach, and stands up on a run', () => {
    // Sheets that let the cloth draw. An eased sheet on these headings luffs,
    // and a luffing sail is not what lays the hull over.
    const close = sailedHeel(62, 0.2, 0.9, 18, 18)
    const beam = sailedHeel(90, 0.45, 0.9, 18, 18)
    const broad = sailedHeel(135, 0.9, 0.2, 18, 18)
    const run = sailedHeel(180, 1, 0, 18, 18)
    const luffing = sailedHeel(90, 0.9, 0.05, 18, 18)

    expect(close.jibLuff).toBeLessThan(0.25)
    expect(beam.jibLuff).toBeLessThan(0.25)
    expect(close.speedKn).toBeGreaterThan(4)
    expect(beam.speedKn).toBeGreaterThan(4)
    expect(Math.abs(close.heel)).toBeGreaterThan(Math.abs(beam.heel))
    expect(Math.abs(beam.heel)).toBeGreaterThan(Math.abs(broad.heel) + deg(6))
    expect(Math.abs(close.heel)).toBeGreaterThan(deg(14))
    expect(Math.abs(beam.heel)).toBeGreaterThan(deg(11))
    expect(Math.abs(close.heel)).toBeLessThanOrEqual(HEEL_MAX + 1e-9)
    expect(Math.abs(run.heel)).toBeLessThan(deg(3))
    expect(Math.abs(luffing.heel)).toBeLessThan(Math.abs(beam.heel) * 0.45)
  })
})

describe('heel on the mesh', () => {
  it('drops the starboard side when the angle is positive', () => {
    const lean = new THREE.Group()
    const rail = new THREE.Object3D()
    // Local +x is port, so the starboard rail sits on −x.
    rail.position.set(-1, 1, 0)
    lean.add(rail)
    lean.rotation.z = 0.4
    lean.updateWorldMatrix(true, true)
    const at = new THREE.Vector3()
    rail.getWorldPosition(at)
    expect(at.y).toBeLessThan(1)
  })
})

describe('heel response', () => {
  it('only adds sail damping for loaded cloth and gives the same response on either tack', () => {
    const reach = deg(65)
    const drawing = sailResponse(reach, 9, 1, 1, 0)
    expect(drawing.rollDamping).toBeGreaterThan(0)
    expect(sailResponse(-reach, 9, 1, 1, 0).rollDamping).toBe(drawing.rollDamping)
    expect(sailResponse(reach, 9, 0.1, 0.1, 0).rollDamping).toBeCloseTo(drawing.rollDamping * 0.1)
    expect(sailResponse(reach, 9, 0, 0, 0).rollDamping).toBe(0)
    expect(sailResponse(reach, 0, 1, 1, 0).rollDamping).toBe(0)
    expect(sailResponse(0, 9, 1, 1, 0).rollDamping).toBe(0)
  })

  it('rolls toward the new angle without passing it', () => {
    const target = deg(20)
    let heel = 0
    for (let i = 0; i < 6; i++) heel = stepHeel(heel, target, 0.05)
    expect(heel).toBeGreaterThan(deg(2))
    expect(heel).toBeLessThan(target)

    let prev = heel
    for (let i = 0; i < 240; i++) {
      heel = stepHeel(heel, target, 0.05)
      expect(heel).toBeGreaterThanOrEqual(prev - 1e-12)
      expect(heel).toBeLessThanOrEqual(target + 1e-12)
      prev = heel
    }
    expect(heel).toBeCloseTo(target, 3)
    expect(stepHeel(target, 0, 0)).toBe(target)
    expect(stepHeel(target, 0, -1)).toBe(target)
  })
})
