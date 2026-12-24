import { createContext, useContext, useLayoutEffect, useMemo } from 'react'
import * as THREE from 'three'
import { MAX_SAILORS } from '../net/protocol'
import { WATERLINE } from './boat/drift'
import { createEngineWash, createWashBatch } from './boat/wash'
import type { VesselKind } from './boat/vessel'
import type { WavePose } from './boat/waves'
import { MS_TO_KN } from './boat/wind'

// Where each loft meets the lake, in metres. The ferry needs a wider patch.
const profiles = {
  sail: { row: 0, bow: 7, stern: -6.6, entry: 0.12, quarter: 1.45, scale: 1 },
  motor: { row: 1, bow: 2.9, stern: -3.77, entry: 0.24, quarter: 1, scale: 1 },
  ferry: { row: 2, bow: 21.6, stern: -21.6, entry: 2.1, quarter: 2.1, scale: 2 },
}
type Profile = typeof profiles[keyof typeof profiles]
const WIDTH = 96
const HEIGHT = 256
const ROWS = Object.keys(profiles).length
const STEP = 0.18 // metres per texel before scaling
const smooth = THREE.MathUtils.smoothstep

// Slope of the dominant deep-water wake arm. Rabaud & Moisy (2013),
// eq. 3. The Kelvin envelope stays fixed while fast boats concentrate
// the visible waves inside it. q is 2π times the squared Froude number.
const KELVIN = 1 / Math.sqrt(8)
export function wakeSpread(speed: number, length: number) {
  const q = 2 * Math.PI * speed * speed / (9.81 * length)
  return q <= 1.5 ? KELVIN : Math.sqrt(q - 1) / (2 * q - 1)
}

// A raised crest with a trough on either side. The next, weaker crest
// peels away inside the first one as the wake opens.
function ridge(x: number) {
  const q = x * x
  return (1 - 1.6 * q) * Math.exp(-q)
}

function waveTrain(across: number, aft: number, start: number) {
  if (aft < -1) return 0
  const run = Math.max(0, aft)
  const width = 0.86 + 0.034 * run
  const offset = across - start - KELVIN * run - 0.48 * (1 - Math.exp(-run))
  // The outer wave separates into short curved crests. As one falls
  // away, the next builds closer to the centre of the track.
  const phase = 1.06 * run + 0.85 * offset
  const packet = smooth(run, 1.2, 7)
  const crest = ridge((offset - 0.34 * packet * Math.sin(phase)) / width)
  const following = ridge((offset + 1.95 + 0.075 * run - 0.42 * Math.sin(phase)) / width)
  return smooth(aft, -1, 0.7) * (
    crest * (1 - packet * (0.23 - 0.28 * Math.cos(phase)))
    + following * packet * (0.48 - 0.22 * Math.cos(phase))
  )
}

function wakeHeight(profile: Profile, x: number, z: number) {
  const across = Math.abs(x) / profile.scale
  const bow = (profile.bow - z) / profile.scale
  const stern = (profile.stern - z) / profile.scale
  const entry = waveTrain(across, bow, profile.entry) * (1 - smooth(bow, 2, 31))
  const quarters = waveTrain(across, stern, profile.quarter) * (1 - smooth(stern, 2, 22))
  // Short, curved transverse waves between the two stern waves.
  const inside = 1 - smooth(across, 0, 1.6 + 0.28 * Math.max(0, stern))
  const train = Math.sin(1.14 * stern - 0.12 * across * across) * inside
    * smooth(stern, 0, 3) * (1 - smooth(stern, 3, 19))
  return 0.26 * entry + 0.245 * quarters + 0.11 * train
}

// Bake height and its derivatives once. Only store the port half and
// reflect the transverse slope on starboard. The texture never changes during a sail.
export function createWakeMap() {
  const data = new Uint8Array(WIDTH * HEIGHT * ROWS * 4)
  const encode = (v: number) => Math.round(128 + 255 * THREE.MathUtils.clamp(v, -0.49, 0.49))
  for (const profile of Object.values(profiles)) {
    const step = STEP * profile.scale
    const r = Math.round(0.8 / step)
    const heights = new Float32Array(WIDTH * HEIGHT)
    for (let i = 0; i < heights.length; i++) {
      const x = (i % WIDTH) * step
      const z = profile.bow + (8 - Math.floor(i / WIDTH)) * step
      heights[i] = wakeHeight(profile, x, z)
    }
    for (let i = 0; i < heights.length; i++) {
      const j = (profile.row * heights.length + i) * 4
      const col = i % WIDTH
      const dx = col === 0 || col === WIDTH - 1 ? 0 : heights[i + 1] - heights[i - 1]
      const dz = (heights[i - WIDTH] ?? 0) - (heights[i + WIDTH] ?? 0)
      data[j] = encode(dx / (2 * step))
      data[j + 1] = encode(dz / (2 * step))
      data[j + 2] = encode(heights[i])
      // Low-pass the displacement across the crest for the 2 m mesh.
      // The full resolution slope and height remain available for shading.
      const left = heights[i - col + Math.abs(col - r)]
      const right = col + r < WIDTH ? heights[i + r] : 0
      data[j + 3] = encode(0.5 * heights[i] + 0.25 * (left + right))
    }
  }
  const map = new THREE.DataTexture(data, WIDTH, HEIGHT * ROWS)
  map.magFilter = map.minFilter = THREE.LinearFilter
  map.needsUpdate = true
  return map
}

export function createHullWake(kind: VesselKind) {
  let lastYaw = 0, lastTime = -1, turn = 0
  return {
    // Reuse the baked profiles at the new waterlines without extra texture rows.
    profile: kind === 'eclipse' ? { ...profiles.ferry, bow: 71.5, stern: -71.5, scale: 6.62 }
      : kind === 'triton' ? { ...profiles.motor, bow: 2, stern: -2.3, scale: 0.65 }
        : profiles[kind],
    range: kind === 'eclipse' ? 600 : 100,
    wash: createEngineWash(),
    spread: 1,
    x: 0, z: 0, yaw: 0, strength: 0, reach: 0, bend: 0,
    hide() {
      this.strength = 0
      this.wash.hide()
    },
    update(pose: WavePose, time: number, hidden: boolean) {
      const { x, z, yaw, speed } = pose
      const reverse = kind === 'ferry' && speed < 0
      const kn = (reverse ? -speed : speed) * MS_TO_KN
      if (hidden || !Number.isFinite(kn + x + z + yaw)) {
        this.hide()
        return
      }
      if (kn <= 0.7) {
        this.strength = 0
        return
      }
      // Bend only the water behind the transom. Estimate turn from the
      // rendered heading so interpolated boats and the pod ferry work too.
      const dt = time - lastTime
      const delta = yaw - lastYaw
      if (this.strength && dt > 0 && dt < 0.5) {
        const rate = Math.atan2(Math.sin(delta), Math.cos(delta)) / dt
        turn += (rate - turn) * (1 - Math.exp(-dt * 3))
      } else turn = 0
      lastYaw = yaw
      lastTime = time
      this.x = x
      this.z = z
      this.yaw = reverse ? yaw + Math.PI : yaw
      this.strength = smooth(kn, 0.7, 7)
      this.reach = smooth(kn, 1, 14)
      this.spread = wakeSpread(speed, WATERLINE[kind].waterlineLength) / KELVIN
      this.bend = THREE.MathUtils.clamp(0.5 * turn / Math.abs(speed), -0.014, 0.014)
    },
  }
}

type HullWake = ReturnType<typeof createHullWake>
export const FleetWakes = createContext<Set<HullWake> | null>(null)

export function useHullWake(kind: VesselKind) {
  const fleet = useContext(FleetWakes)
  const wake = useMemo(() => createHullWake(kind), [kind])
  useLayoutEffect(() => {
    fleet?.add(wake)
    return () => { fleet?.delete(wake) }
  }, [fleet, wake])
  return wake
}

export function createWakeBatch() {
  const fleet = new Set<HullWake>()
  const wash = createWashBatch()
  const vectors = () => Array.from({ length: MAX_SAILORS }, () => new THREE.Vector4())
  // Per hull, three vec4s describe the horizontal frame, the atlas
  // placement, and the strength, trailing length and curvature.
  const frames = vectors(), shapes = vectors(), motion = vectors()
  const uniforms = {
    ...wash.uniforms,
    uWakeCount: { value: 0 },
    uWakeFrames: { value: frames },
    uWakeShapes: { value: shapes },
    uWakeMotion: { value: motion },
  }
  function update(camera: THREE.Vector3, target = camera, pixelAngle = 0) {
    wash.update(fleet, target, camera.distanceTo(target) * pixelAngle)
    let count = 0, nearest = Infinity
    for (const wake of fleet) {
      if (!wake.strength || count === MAX_SAILORS) continue
      const distance = Math.hypot(camera.x - wake.x, camera.z - wake.z, camera.y)
      if (distance >= wake.range) continue
      // Only the nearest moving hull gets sub-grid shading.
      let i = count++
      if (distance < nearest) {
        nearest = distance
        frames[i].copy(frames[0])
        shapes[i].copy(shapes[0])
        motion[i].copy(motion[0])
        i = 0
      }
      const { bow, stern, row, scale } = wake.profile
      frames[i].set(wake.x, wake.z, Math.sin(wake.yaw), Math.cos(wake.yaw))
      shapes[i].set(bow, stern, row, 1 / scale)
      const strength = wake.strength * (1 - smooth(distance, wake.range * 0.65, wake.range))
      motion[i].set(strength, 5 + 17 * wake.reach, wake.bend, wake.spread)
    }
    uniforms.uWakeCount.value = count
  }
  return { fleet, uniforms, update }
}

export const wakeGlsl = /* glsl */ `
  uniform sampler2D uWakeMap;
  uniform int uWakeCount;
  uniform vec4 uWakeFrames[${MAX_SAILORS}];
  uniform vec4 uWakeShapes[${MAX_SAILORS}];
  uniform vec4 uWakeMotion[${MAX_SAILORS}];

  varying vec3 vWake;

  vec3 wakeCoords(vec2 p, int i) {
    vec4 frame = uWakeFrames[i];
    vec4 shape = uWakeShapes[i];
    vec4 motion = uWakeMotion[i];
    vec2 forward = frame.zw;
    vec2 port = vec2(forward.y, -forward.x);
    vec2 offset = p - frame.xy;
    float z = dot(offset, forward);
    float aft = max(shape.y - z, 0.0);
    float x = dot(offset, port) - motion.z * aft * aft;
    // Stretch only the run aft of the stern so neither end detaches.
    float run = shape.x - z - aft * (1.0 - motion.w);
    vec2 texel = vec2(x, run) * (shape.w / ${STEP}) + vec2(0.0, 8.5);
    float fade = 1.0 - smoothstep(0.0, motion.y, aft * shape.w);
    return vec3(texel / vec2(${WIDTH}.0, ${HEIGHT}.0), motion.x * fade);
  }

  vec4 hullWave(vec3 coords, int i) {
    vec2 uv = vec2(abs(coords.x) + 0.5 / ${WIDTH}.0, coords.y);
    if (coords.z <= 0.0 || uv.y <= 0.0 || uv.y >= 1.0 || uv.x >= 1.0) return vec4(0.0);
    uv.y = (uv.y + uWakeShapes[i].z) / ${ROWS}.0;
    vec4 wave = texture2D(uWakeMap, uv) - 128.0 / 255.0;
    vec2 forward = uWakeFrames[i].zw;
    vec2 port = vec2(forward.y, -forward.x);
    vec2 slope = port * (sign(coords.x) * wave.x) + forward * wave.y;
    return vec4(slope, wave.zw) * coords.z;
  }
`
