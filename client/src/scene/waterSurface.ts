import * as THREE from 'three'
import type { Wind } from './boat/wind'
import { waveAmplitude, windWaves } from './boat/waves'

// The 120° downwind sector spans one third of the evenly spaced directions.
export const SURFACE_WAVES = windWaves.length / 3

/** Pack the hull model's travelling waves into vec4s once per frame. */
export function writeSurfaceWaves(out: Float32Array, wind: Wind, time: number) {
  const wx = Math.sin(wind.blowYaw), wz = Math.cos(wind.blowYaw)
  let i = 0
  for (const wave of windWaves) {
    const amplitude = waveAmplitude(wave, wx, wz, wind.waveScale)
    if (amplitude < 1e-8) continue
    out[i++] = wave.x * wave.k
    out[i++] = wave.z * wave.k
    out[i++] = (wave.phase - wave.omega * time) % (2 * Math.PI)
    out[i++] = amplitude
  }
  out.fill(0, i)
}

// At the lowest preset the shortest 9 m wave spans at least four cells near the camera.
// Stretch only the outer rows to reach beyond the lake, without adding triangles.
export const GRID_STEP = 2

export function waterGeometry(width: number, depth: number, [nx, nz]: [number, number]) {
  const plane = new THREE.PlaneGeometry(nx * GRID_STEP, nz * GRID_STEP, nx, nz)
  plane.rotateX(-Math.PI / 2)
  const pos = plane.getAttribute('position')
  function stretch(p: number, halfSpan: number, extent: number) {
    // Keep the inner two-thirds on a regular lattice. Space the rest progressively
    // farther apart as short waves fade back into the long swell.
    const t = Math.max(0, 3 * Math.abs(p) / halfSpan - 2)
    return p + Math.sign(p) * (1.5 * extent - halfSpan) * t ** 9
  }
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, stretch(pos.getX(i), nx * GRID_STEP / 2, width))
    pos.setZ(i, stretch(pos.getZ(i), nz * GRID_STEP / 2, depth))
  }
  return plane
}
