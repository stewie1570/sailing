import { BufferAttribute, Raycaster, Vector3 } from 'three'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { buildEclipseDrive } from './eclipseDrive'
import { eclipse } from './expeditionDynamics'
import { buildEclipse } from './expeditionGeometry'

describe('Eclipse details', () => {
  const hull = buildEclipse()
  const drive = buildEclipseDrive()
  afterAll(() => {
    for (const mesh of [hull, drive.mesh]) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  })
  afterEach(() => drive.update(0, 0, 0, 0, 0, 0, 0))

  it.each([-1, 1])('separates the wing floor from the roof below on side %i', side => {
    const ray = new Raycaster(new Vector3(side * 8.3, 19, 24), new Vector3(0, -1, 0))
    const [wing, roof] = ray.intersectObject(hull)
    expect(wing.point.y).toBeCloseTo(17.18)
    expect(roof.point.y).toBeCloseTo(17.1)
  })

  it.each([-1, 1])('exposes both tunnel rotors through the hull on side %i', side => {
    for (const z of eclipse.bowZ) {
      const ray = new Raycaster(new Vector3(side * 15, -3.45, z), new Vector3(-side, 0, 0))
      expect(ray.intersectObject(hull)).toHaveLength(0)
      expect(ray.intersectObject(drive.mesh).length).toBeGreaterThan(0)
      ray.ray.origin.y += 1.9
      expect(ray.intersectObject(hull).length).toBeGreaterThan(0)
    }
  })

  it('keeps moving parts within draft, in one small mesh, and skips idle uploads', () => {
    const geometry = drive.mesh.geometry
    expect(geometry.index!.count / 3).toBeLessThan(800)
    const position = geometry.getAttribute('position')
    if (!(position instanceof BufferAttribute)) throw new Error('Expected a standalone attribute')
    const original = position.array.slice()
    for (let i = 0; i < 12; i++) {
      drive.update(0.1, 1, -1, 1, i * Math.PI / 6, 0.75, 1)
      geometry.computeBoundingBox()
      expect(geometry.boundingBox!.min.y).toBeGreaterThanOrEqual(-5.9)
      expect(geometry.boundingBox!.max.y).toBeLessThan(0)
    }
    expect(position.array).not.toEqual(original)
    drive.update(0, 0, 0, 0, 0, 0, 0)
    const version = position.version
    drive.update(0.1, 0, 0, 0, 0, 0, 0)
    expect(position.version).toBe(version)
  })
})
