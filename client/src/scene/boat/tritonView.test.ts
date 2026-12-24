import { Euler, Matrix4, Raycaster, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { buildTriton } from './expeditionGeometry'
import { cockpitDirection } from '../cameraDrive'
import { diveLightPower, TRITON_EYE, tritonCockpit } from './tritonView'
import { vesselView } from './vessel'

describe('Triton dive view', () => {
  it('snaps at the orbit limit and tolerates small pinch movements until zooming out', () => {
    const min = vesselView('triton').minDistance
    expect(tritonCockpit(min + 0.15, min, false)).toBe(false)
    expect(tritonCockpit(min, min, false)).toBe(true)
    expect(tritonCockpit(min + 0.15, min, true)).toBe(true)
    expect(tritonCockpit(min + 0.5, min, true)).toBe(false)
  })

  it('looks along the bow as the sub turns and pitches, independent of chase lag', () => {
    const cabin = new Matrix4().makeRotationFromEuler(new Euler(0.13, 1.4, -0.05, 'YXZ'))
    const offset = new Vector3(0, Math.tan(0.34), -1).applyAxisAngle(new Vector3(0, 1, 0), 1.1)
    const direction = cockpitDirection(offset, 1.1, cabin)
    expect(direction.distanceTo(new Vector3(0, 0, 1).transformDirection(cabin))).toBeLessThan(1e-6)
  })

  it('keeps the view through the dome open with the actual hull and console in place', () => {
    const hull = buildTriton()
    const hits = (x: number, y: number) =>
      new Raycaster(TRITON_EYE, new Vector3(x, y, 1).normalize()).intersectObject(hull).length
    for (const x of [-0.55, 0, 0.55]) {
      for (const y of [-0.4, 0, 0.25]) expect(hits(x, y)).toBe(0)
    }
    expect(hits(0, -0.6)).toBeGreaterThan(0)
    hull.geometry.dispose()
    hull.material.dispose()
  })

  it('fades the lamp in over the first metre of a dive', () => {
    expect(diveLightPower(0)).toBe(0)
    expect(diveLightPower(0.55)).toBeCloseTo(0.5)
    expect(diveLightPower(35)).toBe(1)
  })
})
