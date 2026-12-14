import { describe, expect, it } from 'vitest'
import { buildCarGeometry } from './carGeometry'
import { cargoBoxes } from './cameraClip'
import { FERRY_CARGO } from './boat/ferryGeometry'

describe('ferry cars', () => {
  for (const file of [false, true]) {
    it(`fits the old geometry budget and camera boxes on the ${file ? 'deck' : 'dock'}`, () => {
      const geometry = buildCarGeometry(file)
      const positions = geometry.getAttribute('position')
      // Previously each car used four boxes and four eight-sided cylinders.
      expect(geometry.groups).toHaveLength(0)
      expect(geometry.getIndex()!.count / 3).toBeLessThanOrEqual(528)
      expect(positions.count).toBeLessThanOrEqual(912)
      for (const name of ['normal', 'uv', 'color']) {
        const attribute = geometry.getAttribute(name)
        expect(attribute.count).toBe(positions.count)
        expect(attribute.array.every(Number.isFinite)).toBe(true)
      }
      const boxes = cargoBoxes({
        kind: 'ferry',
        cargo: file ? 'deck' : 'dock',
        dock: { x: 0, y: -0.02, z: 0, rotationY: 0 },
        pose: { x: -FERRY_CARGO.x, y: -FERRY_CARGO.y, z: -FERRY_CARGO.z, yaw: 0 },
      })
      const bottoms = [Infinity, Infinity, Infinity]
      const roofs = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < positions.count; i++) {
        const car = boxes.findIndex((box) =>
          Math.abs(positions.getX(i) - box.x) <= box.halfX + 1e-5 &&
          Math.abs(positions.getZ(i) - box.z) <= box.halfZ + 1e-5)
        expect(car).toBeGreaterThanOrEqual(0)
        bottoms[car] = Math.min(bottoms[car], positions.getY(i))
        roofs[car] = Math.max(roofs[car], positions.getY(i))
      }
      boxes.forEach((box, i) => {
        expect(bottoms[i]).toBeCloseTo(box.y0, 5)
        expect(roofs[i]).toBeCloseTo(box.y1, 5)
      })
      geometry.dispose()
    })
  }
})
