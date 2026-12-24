import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { MapData } from '../map/mapData'
import { MAX_SAILORS } from '../net/protocol'
import { expeditionLights } from './boat/expeditionGeometry'
import { FERRY_LIGHTS } from './boat/ferryGeometry'
import { SLOOP_LIGHTS } from './boat/geometry'
import { environment, updateEnvironment } from './environment'
import { CHART_MPP, dockBoxes, dockPiles } from './harborLayout'
import { createLampBatch } from './navigationLights'

const map = { width: 1024, height: 768, metersPerPixel: CHART_MPP } as MapData

describe('navigation lights', () => {
  it('seats one static cube on each lamp post and centers its halo', () => {
    const posts = dockPiles(dockBoxes(map))
    const caps = posts.filter(p => p.lamp)
    const { lanterns, points, update } = createLampBatch(posts)
    const { width, height, depth } = lanterns.geometry.parameters
    expect(width).toBe(height)
    expect(depth).toBe(height)
    expect(lanterns.count).toBe(caps.length)
    const matrix = new THREE.Matrix4()
    const centers = points.geometry.getAttribute('position')
    caps.forEach((post, i) => {
      lanterns.getMatrixAt(i, matrix)
      const center = new THREE.Vector3().setFromMatrixPosition(matrix)
      expect(center.y - height / 2).toBeCloseTo(post.y + post.height)
      expect(center.x).toBeCloseTo(post.x)
      expect(center.z).toBeCloseTo(post.z)
      expect(center).toEqual(new THREE.Vector3().fromBufferAttribute(centers, i))
    })
    const version = lanterns.instanceMatrix.version
    const camera = new THREE.Camera()
    for (const intensity of [1, 0.5, 0]) {
      update(camera, intensity)
      expect(lanterns.material.uniforms.intensity.value).toBe(intensity)
      expect(lanterns.instanceMatrix.version).toBe(version)
    }
  })

  it('fades the lights through twilight and skips drawing halos in daylight', () => {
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

  it.each([
    { name: 'sloop', mounts: SLOOP_LIGHTS, mode: 'sail' },
    { name: 'ferry', mounts: FERRY_LIGHTS, mode: 'power' },
  ] as const)('keeps both $name sidelights on as the hull turns and directs the white lights', ({ mounts, mode }) => {
    const { points, fleet, update } = createLampBatch([])
    const hull = new THREE.Object3D()
    const camera = new THREE.Camera()
    camera.position.set(0, 2, 40)
    camera.updateMatrixWorld()
    fleet.add({ hull, mounts, mode: { current: mode } })
    const colors = points.geometry.getAttribute('color')
    const positions = points.geometry.getAttribute('position')
    for (const yaw of [0, -45, 45, -90, 90, -112, 112, 113, 180]) {
      hull.rotation.y = THREE.MathUtils.degToRad(yaw)
      hull.updateMatrixWorld()
      update(camera, 1)
      expect(colors.getX(0)).toBeGreaterThan(colors.getY(0))
      expect(colors.getY(1)).toBeGreaterThan(colors.getX(1))
      const white = Math.abs(yaw) > 112.5 ? mounts.stern : mode === 'power' ? mounts.mast : null
      expect(points.geometry.drawRange.count).toBe(white ? 3 : 2)
      if (white) {
        expect(colors.getZ(2)).toBeGreaterThan(0.5)
        expect(positions.getY(2)).toBeCloseTo(white.y)
      }
    }
  })

  it('replaces the yacht running lights with two all-round white lights at anchor', () => {
    const { points, fleet, update } = createLampBatch([])
    const hull = new THREE.Object3D()
    const camera = new THREE.Camera()
    const mounts = expeditionLights.eclipse
    fleet.add({ hull, mounts, mode: { current: 'anchor' } })
    const colors = points.geometry.getAttribute('color')
    const positions = points.geometry.getAttribute('position')
    for (const z of [-120, 120]) {
      camera.position.z = z
      camera.updateMatrixWorld()
      update(camera, 1)
      expect(points.geometry.drawRange.count).toBe(2)
      for (const [i, mount] of [mounts.mast, mounts.stern].entries()) {
        expect(positions.getY(i)).toBeCloseTo(mount.y)
        expect(colors.getZ(i)).toBeGreaterThan(0.8)
      }
    }
  })

  it('fits every dock and a full room of yachts with surfaced tenders into one point buffer', () => {
    const posts = dockPiles(dockBoxes(map))
    const caps = posts.filter(p => p.lamp)
    expect(caps.some(p => p.dock.ferryTerminal)).toBe(true)
    expect(caps.some(p => !p.dock.ferryTerminal)).toBe(true)
    const { points, fleet, update } = createLampBatch(posts)
    const camera = new THREE.Camera()
    camera.position.z = 100
    camera.updateMatrixWorld()
    for (let i = 0; i < MAX_SAILORS * 2; i++) {
      const hull = new THREE.Object3D()
      hull.position.z = -i * 50
      hull.updateMatrixWorld()
      fleet.add({ hull, mounts: i % 2 ? expeditionLights.triton : expeditionLights.eclipse, mode: { current: 'power' } })
    }
    update(camera, 1)
    const count = caps.length + MAX_SAILORS * 2 * 3
    expect(points.geometry.drawRange.count).toBe(count)
    expect(points.geometry.getAttribute('position').count).toBe(count)
    for (const ship of fleet) ship.mode.current = 'off'
    update(camera, 1)
    expect(points.geometry.drawRange.count).toBe(caps.length)
  })
})
