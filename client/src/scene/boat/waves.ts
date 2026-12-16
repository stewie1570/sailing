import { swellSlope, WATERLINE } from './drift'
import type { Pose } from './physics'
import type { Air } from './sail'
import type { VesselKind } from './vessel'
import { MS_TO_KN } from './wind'

// Spread wind energy across fixed directions. When the breeze veers we change
// amplitudes, so the phases stay continuous even kilometres from the origin.
const wavelengths = [18, 14, 22, 16, 24, 13, 19, 15, 23, 17, 21, 12]
const waves = wavelengths.map((length, i) => {
  const angle = i * 2 * Math.PI / wavelengths.length
  const k = 2 * Math.PI / length
  return { x: Math.sin(angle), z: Math.cos(angle), k, omega: Math.sqrt(9.81 * k), phase: i * 2.4 }
})

function sinc(x: number) {
  return Math.abs(x) < 1e-6 ? 1 : Math.sin(x) / x
}

export type WavePose = Omit<Pose, 'yawRate'>

/** Short-wave heave in metres, plus pitch (bow down) and roll (port up)
 * in radians. The parent follows the long swell at the centre of the hull. */
export function waveMotion(kind: VesselKind, pose: WavePose, time: number, wind: Air, depth: number) {
  const { x, z, yaw, speed, sway } = pose
  const { waterlineLength: length, waterlineBeam: beam } = WATERLINE[kind]
  const s = Math.sin(yaw), c = Math.cos(yaw)
  const swell = swellSlope(pose, time, WATERLINE[kind])
  let pitch = -swell.forward
  let roll = swell.across
  let heave = 0

  // Short wind waves are below the water mesh resolution. Reduce their
  // height in the shallows as the water shader does for its surface chop.
  const shelter = 0.35 + 0.65 * Math.min(1, Math.max(0, depth / 6))
  const height = 0.1 * (wind.speed * MS_TO_KN / 18) ** 1.25 * shelter
  const wx = Math.sin(wind.blowYaw), wz = Math.cos(wind.blowYaw)
  // Estimate the effective draft including added water mass at 5% of
  // length, with a damping ratio of 0.75 for the three modes.
  const natural = Math.sqrt(9.81 / (0.05 * length))
  for (const wave of waves) {
    const alignment = wave.x * wx + wave.z * wz
    if (alignment <= 0) continue
    const forward = wave.k * (wave.x * s + wave.z * c)
    const across = wave.k * (wave.x * c - wave.z * s)
    // Average a sinusoid over the waterplane. A long hull spans several
    // crests, while the small outboard can follow an individual wave.
    const footprint = sinc(forward * length / 2) * sinc(across * beam / 2)
    // Steady response of a damped oscillator at the encounter frequency.
    // Solving per wave avoids a frame-dependent spring at planing speeds.
    const r = (wave.omega - forward * speed - across * sway) / natural
    const stiffness = 1 - r * r, damping = 1.5 * r
    const amplitude = height * alignment ** 6 * footprint / Math.hypot(stiffness, damping)
    const phase = wave.k * (wave.x * x + wave.z * z) - wave.omega * time
      + wave.phase + Math.atan2(damping, stiffness)
    heave += amplitude * Math.sin(phase)
    const slope = amplitude * Math.cos(phase)
    pitch -= forward * slope
    roll += across * slope
  }
  return { heave, pitch: Math.atan(pitch), roll: Math.atan(roll) }
}
