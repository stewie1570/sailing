import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { RUDDER_LOCK } from './dynamics'
import { OUTBOARD_LOCK } from './motorDynamics'
import { POD_Z } from './ferryDynamics'
import { MOTOR_Z } from './motorDynamics'
import { createEngineWash, createWashBatch, PROP_Z } from './wash'
import { createHullWake, createWakeBatch } from '../hullWake'

const pose = { x: 0, z: 0, yaw: 0, speed: 0, sway: 0 }

// Read the same cells that the lake shader samples.
function density(batch: Pick<ReturnType<typeof createWashBatch>, 'uniforms'>, x: number, z: number) {
  const { uWashMap, uWashOrigin, uWashSpan, uHasWash } = batch.uniforms
  const { data, width } = uWashMap.value.image
  const col = Math.floor((x - uWashOrigin.value.x) * width / uWashSpan.value)
  const row = Math.floor((z - uWashOrigin.value.y) * width / uWashSpan.value)
  return uHasWash.value ? data![row * width + col] : 0
}

describe('propeller turbulence', () => {
  it('churns water while stationary and leaves only hull waves once the wash fades', () => {
    const hull = createHullWake('sail')
    const batch = createWakeBatch()
    batch.fleet.add(hull)
    const camera = new Vector3(0, 4, -12)
    const { uHasWash, uWakeCount } = batch.uniforms
    hull.wash.screws(pose, 0, 1, 0.02, 0)
    hull.wash.screws(pose, 0.5, 0, 0, 0)
    hull.update(pose, 0.5, false)
    batch.update(camera)
    expect(uHasWash.value).toBe(true)
    expect(uWakeCount.value).toBe(0)
    hull.wash.screws(pose, 3, 0, 0, 0)
    hull.update({ ...pose, speed: 5 }, 3, false)
    batch.update(camera)
    expect(uHasWash.value).toBe(false)
    expect(uWakeCount.value).toBe(1)
  })

  it('clears both effects on docking or sinking, including a previously powered hull', () => {
    const hull = createHullWake('sail')
    const moving = { ...pose, speed: 4 }
    hull.wash.screws(moving, 1, 1, 1, 0)
    hull.update(moving, 1, false)
    expect(hull.strength).toBeGreaterThan(0)
    expect(hull.wash.jets.every(j => j.active)).toBe(true)
    hull.update(moving, 2, true)
    expect(hull.strength).toBe(0)
    expect(hull.wash.jets.every(j => !j.active)).toBe(true)
  })

  it('leaves the old discharge moving along the original heading through a turn and neutral', () => {
    const wash = createEngineWash()
    const batch = createWashBatch()
    const fleet = new Set([{ wash }])
    wash.outboard(pose, 0, 1, 0)
    const turned = { ...pose, yaw: Math.PI / 2, x: 2, z: 4 }
    wash.outboard(turned, 0.5, 1, 0)
    batch.update(fleet, new Vector3())
    const hub = MOTOR_Z + PROP_Z
    expect(density(batch, 0, hub - 2.2)).toBeGreaterThan(100)
    wash.outboard(turned, 1.5, 0, 1)
    batch.update(fleet, new Vector3(4.7, 5, -3.2))
    expect(density(batch, 0, hub - 2.2)).toBe(0)
    expect(density(batch, 0, hub - 6.5)).toBeGreaterThan(70)
    expect(density(batch, 2 + hub - 4.3, 4)).toBeGreaterThan(100)
  })

  it('keeps the first stream separate when a stationary outboard swings to the other lock', () => {
    const wash = createEngineWash()
    wash.outboard(pose, 0, 1, 1)
    wash.outboard(pose, 0.1, 1, -1)
    wash.outboard(pose, 1.1, 0, 0)
    const batch = createWashBatch()
    batch.update(new Set([{ wash }]), new Vector3())
    const z = MOTOR_Z - 4.9 * Math.cos(OUTBOARD_LOCK)
    const x = 4.9 * Math.sin(OUTBOARD_LOCK)
    expect(density(batch, -x, z)).toBeGreaterThan(80)
    expect(density(batch, x, z)).toBeGreaterThan(80)
    expect(density(batch, 0, z)).toBe(0)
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
    expect(starboard.samples[0].power).toBeLessThan(port.samples[0].power)
    wash.screws(pose, 2, NaN, -0.02, Infinity)
    expect(wash.jets.every(j => j.samples[1].born === -Infinity)).toBe(true)
  })

  it('reverses at the same hub without reversing bubbles already in the lake', () => {
    const wash = createEngineWash()
    const turned = { ...pose, yaw: Math.PI / 2 }
    wash.outboard(turned, 30000, 1, 1)
    const { frame, samples } = wash.jets[0]
    const ahead = frame.clone()
    expect(ahead.x).toBeCloseTo(MOTOR_Z + PROP_Z * Math.cos(OUTBOARD_LOCK))
    expect(ahead.w).toBeCloseTo(Math.sin(OUTBOARD_LOCK))
    wash.outboard(turned, 30000.01, -0.5, 1)
    expect(frame.x).toBeCloseTo(ahead.x)
    expect(frame.y).toBeCloseTo(ahead.y)
    expect(frame.z).toBeCloseTo(-ahead.z)
    expect(frame.w).toBeCloseTo(-ahead.w)
    expect(samples[0].vx).toBeLessThan(0)
    expect(samples[1].vx).toBeGreaterThan(0)
  })

  it('sends the two pod jets opposite their independent thrust vectors', () => {
    const wash = createEngineWash()
    wash.pods(pose, 1, Math.PI / 2, 1, Math.PI / 2, -1)
    const [bow, stern] = wash.jets
    expect(bow.frame.y).toBeCloseTo(POD_Z)
    expect(stern.frame.y).toBeCloseTo(-POD_Z)
    expect(bow.frame.z).toBeCloseTo(-1)
    expect(stern.frame.z).toBeCloseTo(1)
    wash.pods(pose, 1.1, 0, 1, Math.PI, 1)
    expect(bow.samples[0].vx).toBeLessThan(0)
    expect(stern.samples[0].vx).toBeGreaterThan(0)
    expect(bow.samples[1].vz).toBeLessThan(0)
    expect(stern.samples[1].vz).toBeGreaterThan(0)
  })

  it('keeps both ferry jets at full strength when orbiting and zooming past 64 m', () => {
    const batch = createWakeBatch()
    const ferry = createHullWake('ferry')
    batch.fleet.add(ferry)
    const target = new Vector3(0, 3.6, 0)
    ferry.wash.pods(pose, 0, Math.PI / 2, 1, Math.PI / 2, 1)
    ferry.wash.pods(pose, 1, 0, 0, 0, 0)
    const jets = () => [density(batch, -8.8, POD_Z), density(batch, -8.8, -POD_Z)]
    batch.update(new Vector3(0, 16, -38), target, 0.002)
    const close = jets()
    expect(Math.min(...close)).toBeGreaterThan(120)
    for (const camera of [new Vector3(0, 65, 0), new Vector3(160, 35, 20), new Vector3(0, 240, 0)]) {
      batch.update(camera, target, 0.002)
      expect(jets()).toEqual(close)
    }
  })

  it('shows both screws, bow tunnels and pod together at yacht viewing distance', () => {
    const batch = createWakeBatch()
    const yacht = createHullWake('eclipse')
    batch.fleet.add(yacht)
    yacht.wash.yacht(pose, 0, 1, 1, Math.PI / 2, 1, 1)
    yacht.wash.yacht(pose, 1.3, 0, 0, 0, 0, 0)
    yacht.update({ ...pose, speed: 6 }, 1.3, false)
    batch.update(new Vector3(0, 120, -350), new Vector3(), 0.003)
    expect(batch.uniforms.uWakeCount.value).toBe(1)
    for (const [x, z] of [[6, -87], [-6, -87], [-20, -65], [15, 57], [15, 65]]) {
      expect(density(batch, x, z)).toBeGreaterThan(65)
    }
    expect(batch.uniforms.uWashMap.value.image.data!.byteLength).toBe(65536)
    batch.update(new Vector3(0, 9000, 0), new Vector3(), 0.003)
    expect(batch.uniforms.uHasWash.value).toBe(false)
  })

  it('fills the plume between slow frames without changing the texture size', () => {
    const yacht = createHullWake('eclipse')
    const batch = createWakeBatch()
    batch.fleet.add(yacht)
    for (let n = 0; n <= 6; n++) yacht.wash.yacht(pose, n / 2, 1, 1, 0, 0, 0)
    batch.update(new Vector3(0, 70, -180), new Vector3(), 0.002)
    for (let z = -82; z >= -100; z--) expect(density(batch, 6, z)).toBeGreaterThan(32)
  })

  it('fades wash as it becomes too small to resolve and skips the upload at map scale', () => {
    const batch = createWakeBatch()
    const ferry = createHullWake('ferry')
    batch.fleet.add(ferry)
    ferry.wash.pods(pose, 0, Math.PI / 2, 1, 0, 0)
    ferry.wash.pods(pose, 1, 0, 0, 0, 0)
    const target = new Vector3()
    const camera = new Vector3(0, 600, 0)
    batch.update(camera, target, 0.0008)
    const full = density(batch, -8.8, POD_Z)
    batch.update(camera, target, 0.002)
    const faded = density(batch, -8.8, POD_Z)
    expect(faded).toBeGreaterThan(0)
    expect(faded).toBeLessThan(full)
    const { uHasWash, uWashMap } = batch.uniforms
    const version = uWashMap.value.version
    batch.update(new Vector3(0, 9000, 0), target, 0.002)
    expect(uHasWash.value).toBe(false)
    expect(uWashMap.value.version).toBe(version)
  })

  it.each([1, -1])('keeps a continuous trail with bounded storage at 25 m/s, 10 FPS and throttle %i', rpm => {
    const wash = createEngineWash()
    const batch = createWashBatch()
    const samples = wash.jets[0].samples
    const capacity = samples.length
    for (let i = 0; i <= 100; i++) {
      wash.outboard({ ...pose, z: (i - 100) * 2.5, speed: 25 }, i / 10, rpm, 0)
    }
    batch.update(new Set([{ wash }]), new Vector3())
    for (let m = 2; m <= 20; m += 0.5) expect(density(batch, 0, MOTOR_Z - m)).toBeGreaterThan(10)
    expect(samples.length).toBe(capacity)
    expect(samples.every(sample => sample.born > 6.9)).toBe(true)
    expect(batch.uniforms.uWashMap.value.image.data!.byteLength).toBeLessThanOrEqual(64 * 1024)
  })

  it('skips uploads when far away, hidden or expired and clears history on a teleport', () => {
    const wash = createEngineWash()
    const batch = createWashBatch()
    const fleet = new Set([{ wash }])
    const { uHasWash, uWashMap } = batch.uniforms
    wash.outboard(pose, 0, 1, 0)
    wash.outboard(pose, 0.5, 0, 0)
    batch.update(fleet, new Vector3(80, 0, 0))
    expect(uHasWash.value).toBe(false)
    batch.update(fleet, new Vector3())
    expect(uHasWash.value).toBe(true)
    const version = uWashMap.value.version
    wash.outboard({ ...pose, x: 30 }, 0.6, 0, 0)
    batch.update(fleet, new Vector3())
    expect(uHasWash.value).toBe(false)
    wash.outboard(pose, 1, 1, 0)
    wash.hide()
    wash.outboard(pose, 1.5, 0, 0)
    batch.update(fleet, new Vector3())
    wash.outboard(pose, 2, 1, 0)
    wash.outboard(pose, 6, 0, 0)
    batch.update(fleet, new Vector3())
    expect(uWashMap.value.version).toBe(version)
  })
})
