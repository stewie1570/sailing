import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { MapData } from '../map/mapData'
import { MAX_SAILORS } from '../net/protocol'
import { FERRY_LIGHTS } from './boat/ferryGeometry'
import { SLOOP_LIGHTS } from './boat/geometry'
import { environment, updateEnvironment } from './environment'
import { CHART_MPP, dockBoxes, dockPiles } from './harborLayout'
import { createLampBatch } from './navigationLights'

const map = { width: 1024, height: 768, metersPerPixel: CHART_MPP } as MapData

describe('navigation lights', () => {
  it('fades the lights through twilight and skips drawing them in daylight', () => {
    const batch = createLampBatch(dockPiles(dockBoxes(map)))
    const camera = new THREE.Camera()
    updateEnvironment(12 * 60)
    batch.update(camera, environment.lampIntensity)
    expect(batch.points.visible).toBe(false)
    for (const hour of [6, 18]) {
      updateEnvironment(hour * 60)
      expect(environment.lampIntensity).toBeGreaterThan(0)
      expect(environment.lampIntensity).toBeLessThan(1)
    }
    updateEnvironment(0)
    batch.update(camera, environment.lampIntensity)
    expect(environment.lampIntensity).toBe(1)
    expect(batch.points.visible).toBe(true)
  })

  it('shows red to port, green to starboard and white astern as a hull turns', () => {
    const { points, fleet, update } = createLampBatch([])
    const hull = new THREE.Object3D()
    const camera = new THREE.Camera()
    camera.position.set(0, 2, 40)
    camera.updateMatrixWorld()
    fleet.add({ hull, mounts: SLOOP_LIGHTS, mode: { current: 'sail' } })
    function colors(yaw: number) {
      hull.rotation.y = THREE.MathUtils.degToRad(yaw)
      hull.updateMatrixWorld()
      update(camera, 1)
      const colors = points.geometry.getAttribute('color')
      return Array.from({ length: points.geometry.drawRange.count }, (_, i) =>
        colors.getZ(i) > 0.5 ? 'white' : colors.getX(i) > colors.getY(i) ? 'red' : 'green')
    }
    expect(colors(0)).toEqual(['red', 'green'])
    expect(colors(-112)).toEqual(['red'])
    expect(colors(112)).toEqual(['green'])
    expect(colors(113)).toEqual(['white'])
    expect(colors(180)).toEqual(['white'])
  })

  it('fits every dock and a full room of powered boats into one point buffer', () => {
    const posts = dockPiles(dockBoxes(map))
    const caps = posts.filter(p => p.lamp)
    expect(caps.some(p => p.dock.ferryTerminal)).toBe(true)
    expect(caps.some(p => !p.dock.ferryTerminal)).toBe(true)
    const { points, fleet, update } = createLampBatch(posts)
    const camera = new THREE.Camera()
    camera.position.z = 100
    camera.updateMatrixWorld()
    for (let i = 0; i < MAX_SAILORS; i++) {
      const hull = new THREE.Object3D()
      hull.position.z = -i * 50
      hull.updateMatrixWorld()
      fleet.add({ hull, mounts: i % 2 ? FERRY_LIGHTS : SLOOP_LIGHTS, mode: { current: 'power' } })
    }
    update(camera, 1)
    const count = caps.length + MAX_SAILORS * 3
    expect(points.geometry.drawRange.count).toBe(count)
    expect(points.geometry.getAttribute('position').count).toBe(count)
    for (const ship of fleet) ship.mode.current = 'off'
    update(camera, 1)
    expect(points.geometry.drawRange.count).toBe(caps.length)
  })
})
