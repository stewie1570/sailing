import { describe, expect, it } from 'vitest'
import { windWaves, waveAmplitude } from './boat/waves'
import { QUALITY_PRESETS } from './quality'
import { SURFACE_WAVES, waterGeometry, writeSurfaceWaves } from './waterSurface'

describe('lake surface', () => {
  it('resolves short waves around the camera within the original triangle budget', () => {
    const [nx, nz] = QUALITY_PRESETS.low.waterSegments
    const plane = waterGeometry(8000, 6000, [nx, nz])
    expect(plane.index!.count / 3).toBeLessThanOrEqual(13824)
    const pos = plane.getAttribute('position')
    const xs = Array.from({ length: nx + 1 }, (_, i) => pos.getX(i))
    const zs = Array.from({ length: nz + 1 }, (_, i) => pos.getZ(i * (nx + 1)))
    for (const [points, span] of [[xs, 8000], [zs, 6000]] as const) {
      expect(points[0]).toBeLessThan(-span)
      expect(points.at(-1)).toBeGreaterThan(span)
      for (let i = 1; i < points.length; i++) {
        const spacing = points[i] - points[i - 1]
        expect(spacing).toBeGreaterThan(0)
        if (Math.abs(points[i]) <= 38) expect(spacing).toBeLessThanOrEqual(2)
      }
    }
    plane.dispose()
  })

  it('keeps a similar sea state at every heading without overflowing the shader', () => {
    for (let degree = 0; degree < 360; degree++) {
      const yaw = degree * Math.PI / 180
      const heights = windWaves.map(w => waveAmplitude(w, Math.sin(yaw), Math.cos(yaw), 1))
      expect(heights.filter(h => h >= 1e-8).length).toBeLessThanOrEqual(SURFACE_WAVES)
      // Each travelling sine contributes half its squared amplitude to the variance.
      const rms = Math.sqrt(heights.reduce((sum, h) => sum + h * h / 2, 0))
      expect(rms).toBeGreaterThan(0.075)
      expect(rms).toBeLessThan(0.09)
    }
  })

  it('reconstructs the waves the hulls encounter as wind veers, including after a long session', () => {
    const data = new Float32Array(SURFACE_WAVES * 4)
    const x = -3521, z = 2159
    for (let i = 0; i <= 72; i++) {
      const time = 18000 + i / 30
      const blowYaw = i * Math.PI / 36
      const wind = { blowYaw, speed: 4, waveScale: 1.35, shifting: true }
      writeSurfaceWaves(data, wind, time)
      let rendered = 0
      for (let j = 0; j < data.length; j += 4) {
        rendered += data[j + 3] * Math.sin(data[j] * x + data[j + 1] * z + data[j + 2])
      }
      let actual = 0
      for (const wave of windWaves) {
        const height = waveAmplitude(wave, Math.sin(blowYaw), Math.cos(blowYaw), wind.waveScale)
        actual += height * Math.sin(wave.k * (wave.x * x + wave.z * z) - wave.omega * time + wave.phase)
      }
      expect(rendered).toBeCloseTo(actual, 4)
    }
  })
})
