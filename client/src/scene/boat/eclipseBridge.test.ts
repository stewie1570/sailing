import { Matrix4, Raycaster, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { cockpitDirection } from '../cameraDrive'
import { bridgeStations, createBridgeCamera } from './eclipseBridge'
import { buildEclipse } from './expeditionGeometry'
import { vesselView } from './vessel'

const view = vesselView('eclipse')

describe('Eclipse bridge', () => {
  it('puts each station on deck with a clear view ahead and the wings over opposite sides', () => {
    const hull = buildEclipse()
    const camera = createBridgeCamera()
    const target = new Vector3()
    const orbit = new Vector3(0, view.height - view.look, -view.back)
    for (const name of ['center', 'port', 'starboard'] as const) {
      camera.request = name
      const eye = camera.step(orbit, target, 0.6, true)!
      const direction = cockpitDirection(orbit.clone(), 0.6, new Matrix4())
      expect(new Raycaster(eye, direction).intersectObject(hull)).toHaveLength(0)
      const deck = new Raycaster(eye, new Vector3(0, -1, 0)).intersectObject(hull)[0]
      expect(deck.distance).toBeCloseTo(eye.y - (name === 'center' ? 17.1 : 17.18))
      expect(direction.z).toBeGreaterThan(0.9)
      if (name === 'center') {
        expect(eye.x).toBe(0)
        expect(direction.x).toBeCloseTo(0)
        // The steps of the deckhouse must not obscure the helipad.
        const pad = new Vector3(0, 6.1, 60).sub(eye)
        expect(new Raycaster(eye, pad.clone().normalize(), 0, pad.length() - 1).intersectObject(hull)).toHaveLength(0)
      } else {
        const side = name === 'port' ? 1 : -1
        expect(eye.x * side).toBeGreaterThan(10)
        expect(direction.x * side).toBeGreaterThan(0)
        expect(direction.y).toBeLessThan(-0.25)
      }
    }
    hull.geometry.dispose()
    hull.material.dispose()
  })

  it('preserves the outside orbit across wing changes and a turn', () => {
    const camera = createBridgeCamera()
    const position = new Vector3(40, 20, -90)
    const target = new Vector3()
    camera.request = 'port'
    camera.step(position, target, 0, true)
    camera.request = 'starboard'
    camera.step(position, target, 0, true)
    target.set(100, 1, 32)
    camera.request = 'outside'
    expect(camera.step(position, target, Math.PI / 2, true)).toBeUndefined()
    expect(position.distanceTo(new Vector3(10, 21, -8))).toBeLessThan(1e-6)
  })

  it('snaps to center at minimum zoom, exits on zoom out and clears a station on sinking', () => {
    const camera = createBridgeCamera()
    const position = new Vector3(0, 0, -view.minDistance)
    const target = new Vector3()
    expect(camera.step(position, target, 0, true)).toBe(bridgeStations.center.eye)
    position.setLength(view.minDistance + 0.1)
    expect(camera.step(position, target, 0, true)).toBe(bridgeStations.center.eye)
    position.setLength(view.minDistance + 0.5)
    expect(camera.step(position, target, 0, true)).toBeUndefined()
    expect(position.z).toBe(-view.back)
    camera.request = 'port'
    camera.step(position, target, 0, true)
    expect(camera.step(position, target, 0, false)).toBeUndefined()
    expect(camera.active).toBe('outside')
  })
})
