import { Vector3, type Mesh } from 'three'
import { expect, it } from 'vitest'
import { PLATFORM_FACE, PLATFORM_LENGTH } from '../pilotChallenge'
import { hullSkinGap } from '../cameraClip'
import { buildEclipseDrive } from './eclipseDrive'
import { buildEclipse, buildPilotDocks, buildTriton, eclipseCameraShape, eclipseShape, tritonShape } from './expeditionGeometry'
import type { BoatShape } from './geometry'

function outside(mesh: Mesh, shape: BoatShape, highest = Infinity) {
  const body = { x: 0, y: 0, z: 0, yaw: 0, shape }
  const vertex = new Vector3()
  const positions = mesh.geometry.attributes.position
  let gap = 0
  for (let i = 0; i < positions.count; i++) {
    vertex.fromBufferAttribute(positions, i)
    if (vertex.y <= highest) gap = Math.max(gap, hullSkinGap(body, vertex))
  }
  return gap
}

it('encloses the rendered sub, underwater hull and moving gear within a millimetre', () => {
  const drive = buildEclipseDrive()
  const ship = buildEclipse(), tender = buildTriton()
  try {
    expect(outside(tender, tritonShape)).toBeLessThan(0.001)
    expect(outside(ship, eclipseShape, -1)).toBeLessThan(0.001)
    expect(outside(ship, eclipseCameraShape)).toBeLessThan(0.001)
    const boom = { x: 0, y: 0, z: 0, yaw: 0, shape: eclipseCameraShape }
    expect(hullSkinGap(boom, { x: -5, y: 9, z: -77 })).toBeLessThan(0)
    expect(hullSkinGap(boom, { x: 0, y: 14.3, z: -70 })).toBeLessThan(0)
    expect(hullSkinGap(boom, { x: 0, y: 8.5, z: -72 })).toBeLessThan(0)
    for (let i = 0; i < 12; i++) {
      drive.update(0.17, 1, -1, i % 2 ? 1 : -1, i * Math.PI / 6, 0.5, 1)
      expect(outside(drive.mesh, eclipseShape)).toBeLessThan(0.001)
    }
  } finally {
    for (const mesh of [tender, ship, drive.mesh]) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
})

it('draws both boarding platforms and their gold markers in two batches', () => {
  const docks = buildPilotDocks()
  expect(docks).toHaveLength(2)
  const [deck, markers] = docks
  expect(deck.material.type).toBe('MeshLambertMaterial')
  expect(markers.material.type).toBe('MeshBasicMaterial')
  deck.geometry.computeBoundingBox()
  const bounds = deck.geometry.boundingBox!
  expect(bounds.min.x).toBeCloseTo(-PLATFORM_FACE)
  expect(bounds.max.x).toBeCloseTo(PLATFORM_FACE)
  expect(bounds.max.z - bounds.min.z).toBeCloseTo(PLATFORM_LENGTH)
  for (const mesh of docks) {
    expect(mesh.geometry.attributes.color.count).toBe(mesh.geometry.attributes.position.count)
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
})
