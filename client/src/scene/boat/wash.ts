import * as THREE from 'three'
import { MAX_SAILORS } from '../../net/protocol'
import { RUDDER_LOCK } from './dynamics'
import { POD_Z } from './ferryDynamics'
import { helmHardware } from './geometry'
import { MOTOR_Z } from './motorDynamics'
import type { WavePose } from './waves'

export const PROP_Z = -0.34
export const POD_SCREW_OFFSET = 1.05
export const WASH_REPEAT = 22
const MAX_JETS = 2 * MAX_SAILORS

// A surface footprint for each submerged jet. The screw accelerates water
// opposite the thrust, even before the hull starts moving.
function createJet(phase = 0) {
  const frame = new THREE.Vector4() // world origin xz and downstream unit vector
  const shape = new THREE.Vector4(0, 0, 0, phase) // inverse reach, radius, strength, travel
  let previous = 0
  function set(pose: WavePose, time: number, throttle: number, x: number, z: number,
               angle: number, offset: number, radius: number, reach: number) {
    const dt = Math.min(0.1, Math.max(0, time - previous))
    previous = time
    const power = Math.min(1, Math.abs(throttle))
    if (power <= 0.02 || !Number.isFinite(throttle + angle + pose.x + pose.z + pose.yaw + pose.speed + pose.sway)) {
      shape.z = 0
      return
    }
    const s = Math.sin(pose.yaw), c = Math.cos(pose.yaw)
    const dx = Math.sin(pose.yaw + angle), dz = Math.cos(pose.yaw + angle)
    const sign = -Math.sign(throttle)
    frame.set(pose.x + c * x + s * z + offset * dx, pose.z - s * x + c * z + offset * dz, sign * dx, sign * dz)
    // Integrate travel so changing the throttle cannot jump the foam phase.
    // Passing water also carries bubbles downstream relative to the boat.
    const flow = Math.max(0, -sign * (pose.speed * Math.cos(angle) + pose.sway * Math.sin(angle)))
    const travel = (shape.w + dt * (0.6 + 2.8 * power + flow)) % WASH_REPEAT
    const length = reach * (0.44 + 0.56 * power) + 0.55 * flow
    shape.set(1 / length, radius, power, travel)
  }
  return { frame, shape, set }
}

export function createEngineWash() {
  const first = createJet(), second = createJet(7)
  return {
    jets: [first, second],
    hide() { first.shape.z = second.shape.z = 0 },
    screws(pose: WavePose, time: number, port: number, starboard: number, rudder: number) {
      const { portScrew, starboardScrew, rudder: blade } = helmHardware()
      const helm = THREE.MathUtils.clamp(Number.isFinite(rudder) ? rudder : 0, -1, 1) * RUDDER_LOCK
      // Ahead, steer the discharge where it crosses the blade. In reverse
      // the jet misses the blade and spills forward around the hull.
      first.set(pose, time, port, portScrew.x, port < 0 ? portScrew.z : blade.z, port < 0 ? 0.35 : helm, 0, 0.56, 11)
      second.set(pose, time, starboard, starboardScrew.x, starboard < 0 ? starboardScrew.z : blade.z, starboard < 0 ? -0.35 : helm, 0, 0.56, 11)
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

export function createWashBatch() {
  const frames = Array.from({ length: MAX_JETS }, () => new THREE.Vector4())
  const shapes = Array.from({ length: MAX_JETS }, () => new THREE.Vector4())
  const uniforms = {
    uJetCount: { value: 0 },
    uJetFrames: { value: frames },
    uJetShapes: { value: shapes },
  }
  const distances = new Float64Array(MAX_JETS)
  function update(fleet: Set<{ wash: ReturnType<typeof createEngineWash> }>, camera: THREE.Vector3) {
    let count = 0
    for (const { wash } of fleet) {
      for (const { frame, shape } of wash.jets) {
        if (!shape.z || count === MAX_JETS) continue
        const distance = Math.hypot(camera.x - frame.x, camera.z - frame.y, camera.y)
        if (distance >= 65) continue
        // Keep only the two nearest jets at pixel resolution.
        let i = count++
        while (i > 0 && distance < distances[i - 1]) {
          distances[i] = distances[i - 1]
          frames[i].copy(frames[i - 1])
          shapes[i].copy(shapes[i - 1])
          i--
        }
        distances[i] = distance
        frames[i].copy(frame)
        shapes[i].copy(shape)
        shapes[i].z *= 1 - THREE.MathUtils.smoothstep(distance, 45, 65)
      }
    }
    uniforms.uJetCount.value = count
  }
  return { uniforms, update }
}

export const washGlsl = /* glsl */ `
  uniform int uJetCount;
  uniform vec4 uJetFrames[${MAX_JETS}];
  uniform vec4 uJetShapes[${MAX_JETS}];
  varying vec4 vJets;
  varying float vDistantWash;

  vec2 jetCoords(vec2 p, vec4 frame) {
    vec2 d = p - frame.xy;
    return vec2(dot(d, frame.zw), dot(d, vec2(frame.w, -frame.z)));
  }

  // Entrainment widens the jet and dilutes the core downstream.
  float jetStrength(vec2 p, vec4 shape) {
    float t = p.x * shape.x;
    float radius = shape.y + 0.18 * p.x;
    if (t <= 0.0 || t >= 1.0 || abs(p.y) >= radius) return 0.0;
    float edge = 1.0 - smoothstep(0.0, radius, abs(p.y));
    return shape.z * edge * smoothstep(0.0, 0.09, t) * (1.0 - smoothstep(0.05, 1.0, t));
  }
`
