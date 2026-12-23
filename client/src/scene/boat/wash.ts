import * as THREE from 'three'
import { RUDDER_LOCK } from './dynamics'
import { POD_Z } from './ferryDynamics'
import { helmHardware } from './geometry'
import { MOTOR_Z } from './motorDynamics'
import type { WavePose } from './waves'

export const PROP_Z = -0.34
export const POD_SCREW_OFFSET = 1.05
const MIN_STEP = 1 / 30
const MAX_GAP = 0.2
const MAX_STEPS = Math.ceil(MAX_GAP / MIN_STEP) + 1
const LIFETIME = 3
const CAPACITY = Math.ceil(LIFETIME / MIN_STEP) + 1

// Once released, water moves in the lake frame. Only the next sample
// sees the new heading, gear, engine aim or position.
function createJet(phase = 0) {
  const samples = Array.from({ length: CAPACITY }, () => ({
    born: -Infinity, x: 0, z: 0, vx: 0, vz: 0, life: 0, power: 0, radius: 0, spread: 0,
  }))
  const frame = new THREE.Vector4() // current nozzle xz and discharge direction
  let previous = -Infinity, lastX = 0, lastZ = 0, next = 0, cursor = 0
  let expires = -Infinity
  let running = false

  function clear() {
    if (expires !== -Infinity) {
      for (const sample of samples) sample.born = -Infinity
      expires = -Infinity
    }
    running = false
  }

  function set(pose: WavePose, time: number, throttle: number, x: number, z: number,
               angle: number, offset: number, radius: number, reach: number) {
    const dt = time - previous
    if (!Number.isFinite(time + pose.x + pose.z + pose.yaw + pose.speed + pose.sway)) {
      clear()
      return
    }
    if (dt < 0 || (pose.x - lastX) ** 2 + (pose.z - lastZ) ** 2 > 12 ** 2) clear()
    lastX = pose.x
    lastZ = pose.z
    previous = time
    const power = Math.min(1, Math.abs(throttle))
    if (power <= 0.02 || !Number.isFinite(throttle + angle)) {
      running = false
      return
    }
    const s = Math.sin(pose.yaw), c = Math.cos(pose.yaw)
    const dx = Math.sin(pose.yaw + angle), dz = Math.cos(pose.yaw + angle)
    const sign = -Math.sign(throttle)
    const ox = pose.x + c * x + s * z + offset * dx
    const oz = pose.z - s * x + c * z + offset * dz
    // Size and space the patches by how fast the nozzle moves away
    // from its discharge. Only jet velocity moves the released water.
    const speed = (0.6 + 2.8 * power) * reach / 11
    const separation = Math.max(speed, Math.hypot(
      pose.speed - sign * speed * Math.cos(angle),
      pose.sway - sign * speed * Math.sin(angle),
    ))
    const length = reach * (0.44 + 0.56 * power) + 0.55 * (separation - speed)
    const life = Math.min(LIFETIME, length / separation)

    // Keep adjacent patches overlapping. Wide, slow jets need fewer samples.
    const interval = THREE.MathUtils.clamp(0.6 * radius / separation, MIN_STEP, 0.125)
    // Fill between frames at low FPS, but never bridge gear changes,
    // sudden changes of direction or a paused tab.
    if (!running || dt > MAX_GAP || sign * (dx * frame.z + dz * frame.w) < 0.9) next = time
    for (let i = 0; i < MAX_STEPS && next <= time + 1e-8; i++) {
      const t = dt > 0 ? Math.max(0, (time - next) / dt) : 0
      const sample = samples[cursor]
      sample.born = next
      sample.x = ox + (frame.x - ox) * t
      sample.z = oz + (frame.y - oz) * t
      sample.vx = speed * THREE.MathUtils.lerp(sign * dx, frame.z, t)
      sample.vz = speed * THREE.MathUtils.lerp(sign * dz, frame.w, t)
      sample.life = life
      sample.radius = radius
      sample.spread = 0.18 * separation
      // Small variations travel with the released water.
      sample.power = power * (0.91 + 0.09 * Math.sin(phase + next * 12))
      expires = Math.max(expires, next + life)
      cursor = (cursor + 1) % CAPACITY
      next += interval
    }
    frame.set(ox, oz, sign * dx, sign * dz)
    running = true
  }
  return {
    samples, frame, set, clear,
    get time() { return previous },
    get active() { return previous < expires },
  }
}

export function createEngineWash() {
  const first = createJet(), second = createJet(7)
  return {
    jets: [first, second],
    hide() {
      first.clear()
      second.clear()
    },
    screws(pose: WavePose, time: number, port: number, starboard: number, rudder: number) {
      const { portScrew, starboardScrew, rudder: blade } = helmHardware()
      const helm = THREE.MathUtils.clamp(Number.isFinite(rudder) ? rudder : 0, -1, 1) * RUDDER_LOCK
      // Ahead, steer the discharge where it crosses the blade. In reverse
      // the jet misses the blade and spills forward around the hull.
      first.set(pose, time, port, portScrew.x, port < 0 ? portScrew.z : blade.z, port < 0 ? 0.35 : helm, 0, 0.56, 11)
      second.set(pose, time, starboard, starboardScrew.x, starboard < 0 ? starboardScrew.z : blade.z, starboard < 0 ? -0.35 : helm, 0, 0.56, 11)
    },
    yacht(pose: WavePose, time: number, port: number, starboard: number, az: number, pod: number, bow: number) {
      // Reuse two jets. At low speed show the lateral manoeuvring devices.
      if (Math.abs(bow) > Math.abs(port)) first.set(pose, time, bow, 0, 61, -Math.PI / 2, 0, 2, 24)
      else first.set(pose, time, port, 6, -65, 0, 0, 2.6, 42)
      if (Math.abs(pod) > Math.abs(starboard)) second.set(pose, time, pod, 0, -65, az, 0, 2.4, 38)
      else second.set(pose, time, starboard, -6, -65, 0, 0, 2.6, 42)
    },
    outboard(pose: WavePose, time: number, rpm: number, steering: number) {
      first.set(pose, time, rpm, 0, MOTOR_Z, steering * RUDDER_LOCK, PROP_Z, rpm < 0 ? 1.1 : 0.76, 14)
    },
    pods(pose: WavePose, time: number, bowAim: number, bow: number, sternAim: number, stern: number) {
      first.set(pose, time, bow, 0, POD_Z, bowAim, -POD_SCREW_OFFSET, 1.6, 25)
      second.set(pose, time, stern, 0, -POD_Z, sternAim, -POD_SCREW_OFFSET, 1.6, 25)
    },
  }
}

// One byte per half-metre cell around the orbit target. Draw only the small disks
// covered by live samples. No loop over boats or history in the shader.
const SIZE = 256
const CELL = 0.5
const RANGE = SIZE * CELL / 2

export function createWashBatch() {
  const data = new Uint8Array(SIZE * SIZE)
  const map = new THREE.DataTexture(data, SIZE, SIZE, THREE.RedFormat)
  map.magFilter = map.minFilter = THREE.LinearFilter
  const origin = new THREE.Vector2()
  const uniforms = {
    uWashMap: { value: map },
    uWashOrigin: { value: origin },
    uHasWash: { value: false },
  }

  function update(fleet: Set<{ wash: ReturnType<typeof createEngineWash> }>, target: THREE.Vector3, metresPerPixel = 0) {
    uniforms.uHasWash.value = false
    // At map scale, fade as one pixel covers one to four wash cells.
    const visibility = 1 - THREE.MathUtils.smoothstep(metresPerPixel, CELL, 4 * CELL)
    if (!visibility) return
    // The lens can be well outside this patch while both pods are in view.
    // Snap to lake cells so following the boat never drags old wash along.
    origin.set(Math.floor(target.x / CELL) - SIZE / 2, Math.floor(target.z / CELL) - SIZE / 2).multiplyScalar(CELL)
    for (const { wash } of fleet) {
      for (const jet of wash.jets) {
        if (!jet.active) continue
        const time = jet.time
        for (const sample of jet.samples) {
          const age = time - sample.born
          if (age < 0 || age >= sample.life) continue
          const x = sample.x + sample.vx * age
          const z = sample.z + sample.vz * age
          const d2 = (x - target.x) ** 2 + (z - target.z) ** 2
          if (d2 >= RANGE ** 2) continue
          const fade = 1 - THREE.MathUtils.smoothstep(d2, 45 ** 2, RANGE ** 2)
          const t = age / sample.life
          const strength = 255 * visibility * sample.power * fade * THREE.MathUtils.smoothstep(t, 0, 0.09)
            * (1 - THREE.MathUtils.smoothstep(t, 0.05, 1))
          if (strength < 1) continue
          if (!uniforms.uHasWash.value) {
            data.fill(0)
            uniforms.uHasWash.value = true
          }
          stamp((x - origin.x) / CELL - 0.5, (z - origin.y) / CELL - 0.5,
            (sample.radius + sample.spread * age) / CELL, strength)
        }
      }
    }
    if (uniforms.uHasWash.value) map.needsUpdate = true
  }

  // Max keeps overlapping samples from whitening the entire plume.
  function stamp(x: number, z: number, radius: number, strength: number) {
    const minX = Math.max(1, Math.ceil(x - radius)), maxX = Math.min(SIZE - 2, Math.floor(x + radius))
    const minZ = Math.max(1, Math.ceil(z - radius)), maxZ = Math.min(SIZE - 2, Math.floor(z + radius))
    const inv = 1 / (radius * radius)
    for (let j = minZ; j <= maxZ; j++) {
      const row = 1 - (j - z) ** 2 * inv
      for (let i = minX; i <= maxX; i++) {
        const weight = row - (i - x) ** 2 * inv
        if (weight <= 0) continue
        const index = j * SIZE + i
        data[index] = Math.max(data[index], strength * weight * weight)
      }
    }
  }
  return { uniforms, update }
}

export const washGlsl = /* glsl */ `
  uniform sampler2D uWashMap;
  uniform vec2 uWashOrigin;
  uniform bool uHasWash;
  float washAt(vec2 p) {
    vec2 uv = (p - uWashOrigin) / ${(SIZE * CELL).toFixed(1)};
    if (any(greaterThan(abs(uv - 0.5), vec2(0.5)))) return 0.0;
    return texture2D(uWashMap, uv).r;
  }
`
