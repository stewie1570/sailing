import { swellSlope, WATERLINE } from './drift'
import type { Pose } from './physics'
import type { Air } from './sail'
import type { VesselKind } from './vessel'
import { steadyWaveScale } from './wind'

// Stagger three wavelength bands by 15° so even a steady wind produces
// groups of larger crests and gaps between them. Keep the directions and
// frequencies fixed to avoid phase jumps when the wind veers.
// Amplitudes in metres give about 8 cm RMS surface height at 18 knots.
const bands = [
  { amplitude: 0.052, lengths: [10, 12, 9.5, 11.5, 9, 12.5, 10.5, 11] },
  { amplitude: 0.078, lengths: [17, 20, 15, 18, 21, 16, 19, 14] },
  { amplitude: 0.068, lengths: [28, 24, 31, 26, 34, 27, 32, 25] },
]

export const windWaves = bands.flatMap(({ amplitude, lengths }, band) =>
  lengths.map((length, i) => {
    const angle = (i + band / bands.length) * 2 * Math.PI / lengths.length
    const k = 2 * Math.PI / length
    const phase = i * 2.4 + band * 1.7
    return { x: Math.sin(angle), z: Math.cos(angle), k, omega: Math.sqrt(9.81 * k), phase, amplitude }
  }),
)

/** Taper smoothly to zero at 60° off the wind. Each band has nearly
 * constant total energy as the wind turns between adjacent directions. */
export function waveAmplitude(wave: typeof windWaves[number], wx: number, wz: number, scale: number) {
  const alignment = wave.x * wx + wave.z * wz
  const weight = Math.max(0, 2 * alignment - 1)
  return wave.amplitude * scale * weight * weight
}

function sinc(x: number) {
  return Math.abs(x) < 1e-6 ? 1 : Math.sin(x) / x
}

export type WavePose = Omit<Pose, 'yawRate'>

/** Short-wave heave in metres, plus pitch (bow down) and roll (port up)
 * in radians. The parent follows the long swell at the centre of the hull. */
export function waveMotion(kind: VesselKind, pose: WavePose, time: number, wind: Air & { waveScale?: number }, depth: number, sailDamping = 0) {
  const { x, z, yaw, speed, sway } = pose
  const { waterlineLength: length, waterlineBeam: beam } = WATERLINE[kind]
  const s = Math.sin(yaw), c = Math.cos(yaw)
  const swell = swellSlope(pose, time, WATERLINE[kind])
  let pitch = -swell.forward
  let roll = swell.across
  let heave = 0

  // Same shelter in shallow water as the surface shader.
  const shelter = 0.35 + 0.65 * Math.min(1, Math.max(0, depth / 6))
  const scale = wind.waveScale ?? steadyWaveScale(wind.speed)
  const wx = Math.sin(wind.blowYaw), wz = Math.cos(wind.blowYaw)
  // Estimate the effective draft including added water mass at 5% of length.
  const natural = Math.sqrt(9.81 / (0.05 * length))
  // More flow past the hull resists oscillation. Scale speed by waterline
  // length (Froude number) and limit the gain as the motorboat planes.
  const froude = Math.abs(speed) / Math.sqrt(9.81 * length)
  const flow = froude / Math.hypot(0.35, froude)
  const hullDamping = 0.75 + 0.4 * flow
  // The sloop's keel resists the sideways sweep of a rolling hull even
  // under engine. The drawing rig adds a separate aerodynamic contribution.
  const rollDamping = hullDamping + (kind === 'sail' ? 0.5 * flow + sailDamping : 0)
  for (const wave of windWaves) {
    const height = waveAmplitude(wave, wx, wz, scale)
    if (height === 0) continue
    const forward = wave.k * (wave.x * s + wave.z * c)
    const across = wave.k * (wave.x * c - wave.z * s)
    // Average a sinusoid over the waterplane. A long hull spans several
    // crests, while the small outboard can follow an individual wave.
    const footprint = sinc(forward * length / 2) * sinc(across * beam / 2)
    // Steady response of a damped oscillator at the encounter frequency.
    // Solving per wave avoids a frame-dependent spring at planing speeds.
    const r = (wave.omega - forward * speed - across * sway) / natural
    const stiffness = 1 - r * r
    const damping = 2 * hullDamping * r
    const rollDrag = 2 * rollDamping * r
    const amplitude = height * shelter * footprint
    const phase = wave.k * (wave.x * x + wave.z * z) - wave.omega * time + wave.phase
    const rise = amplitude * Math.sin(phase), slope = amplitude * Math.cos(phase)
    // Resolve the sine and cosine terms separately so roll has its own
    // amplitude and phase lag without changing pitch or vertical motion.
    const divisor = stiffness ** 2 + damping ** 2
    heave += (stiffness * rise + damping * slope) / divisor
    pitch -= forward * (stiffness * slope - damping * rise) / divisor
    roll += across * (stiffness * slope - rollDrag * rise) / (stiffness ** 2 + rollDrag ** 2)
  }
  return { heave, pitch: Math.atan(pitch), roll: Math.atan(roll) }
}
