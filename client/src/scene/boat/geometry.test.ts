import { Raycaster, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { buildSailboat } from './geometry'

it('covers the deck up to the hull on both sides', () => {
  const boat = buildSailboat()
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
  // Look down from below the lifelines just inside the hull, aft, amidships and forward.
  for (const [x, z] of [[1.8, -5], [2, -1.5], [0.82, 5]]) {
    for (const side of [-1, 1]) {
      ray.ray.origin.set(side * x, 1.7, z)
      const [hit] = ray.intersectObject(boat)
      expect(hit, `Missing deck at x=${side * x}, z=${z}`).toBeDefined()
      expect(hit.face?.normal.y).toBeGreaterThan(0.9)
    }
  }
  boat.geometry.dispose()
  if (!Array.isArray(boat.material)) boat.material.dispose()
})
