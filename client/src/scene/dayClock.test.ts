import type { MeshLambertMaterial } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildJib, buildMainsail, buildSpin } from './boat/geometry'
import { formatTime, gameMinutes, startDay } from './dayClock'
import { environment, skyUniforms, updateEnvironment } from './environment'

describe('lake time', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('picks a fresh starting minute across the whole day for each new outing', () => {
    vi.spyOn(performance, 'now').mockReturnValue(500)
    const random = vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.99999)
    startDay()
    expect(formatTime(gameMinutes())).toBe('00:00')
    startDay()
    expect(formatTime(gameMinutes())).toBe('23:59')
    startDay(721.5)
    expect(gameMinutes()).toBe(721.5)
    expect(random).toHaveBeenCalledTimes(2)
  })

  it('advances an hour per minute and repeats after 24 real minutes, regardless of frames', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(100)
    startDay(15 * 60)
    expect(formatTime(gameMinutes())).toBe('15:00')
    now.mockReturnValue(60_100)
    expect(formatTime(gameMinutes())).toBe('16:00')
    now.mockReturnValue(24 * 60_000 + 100)
    expect(formatTime(gameMinutes())).toBe('15:00')
  })

  it('preserves fractional minutes when joining a room and rolls through midnight', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0)
    startDay(1439.5)
    expect(formatTime(gameMinutes())).toBe('23:59')
    now.mockReturnValue(500)
    expect(formatTime(gameMinutes())).toBe('00:00')
    now.mockReturnValue(5500)
    expect(formatTime(gameMinutes())).toBe('00:05')
  })
})

describe('lake lighting', () => {
  it('fades the fill on already rigged sails and restores it the next day', () => {
    updateEnvironment(12 * 60)
    const sails = [buildMainsail(), buildJib(), buildSpin()]
    const materials = sails.map(sail => sail.material as MeshLambertMaterial)
    const noon = materials.map(material => material.emissive.clone())
    updateEnvironment(17 * 60)
    materials.forEach((material, i) => {
      expect(material.emissive.r).toBeGreaterThan(0)
      expect(material.emissive.r).toBeLessThan(noon[i].r)
    })
    updateEnvironment(0)
    for (const material of materials) expect(material.emissive.toArray()).toEqual([0, 0, 0])
    updateEnvironment(12 * 60)
    expect(materials.map(material => material.emissive)).toEqual(noon)
  })

  it('moves the sun from east to west through a shared set of shader values', () => {
    const uniforms = skyUniforms()
    updateEnvironment(6 * 60)
    expect(uniforms.uSunDir.value.x).toBeCloseTo(1)
    const dawn = uniforms.uSkyHorizon.value.clone()
    updateEnvironment(12 * 60)
    expect(uniforms.uSunDir.value.y).toBeGreaterThan(0)
    expect(environment.tint.r).toBe(1)
    updateEnvironment(18 * 60)
    expect(uniforms.uSunDir.value.x).toBeCloseTo(-1)
    expect(uniforms.uSkyHorizon.value.b).toBeLessThan(dawn.b)
  })

  it('keeps a dim, cool light on the deck at night and wraps smoothly at midnight', () => {
    updateEnvironment(0)
    const { sunColor, sunDirection, hemiSky } = environment
    expect(sunColor.b).toBeGreaterThan(sunColor.r)
    expect(sunDirection.y).toBeGreaterThan(0)
    expect(hemiSky.b).toBeGreaterThan(0)
    const midnight = sunDirection.clone()
    updateEnvironment(1439.99)
    expect(sunDirection.distanceTo(midnight)).toBeLessThan(0.001)
    const moon = sunColor.clone()
    updateEnvironment(12 * 60)
    expect(sunColor.b).toBeGreaterThan(moon.b)
  })
})
