import { Color, Matrix4, Vector3, type InstancedMesh } from 'three'
import { expect, it } from 'vitest'
import { buildJib, buildSpin, jibFrame, poseJib, poseSpin, rigFrame, spinFrame, CARGO_DECK, ROPE, TRAVELER } from './geometry'
import { SHEET_MAX } from './sail'
import { createSheets } from './sheets'

function setup() {
  const jib = buildJib()
  const spin = buildSpin()
  const rig = rigFrame()
  const sheets = createSheets(rig)
  const trim = { hoist: 1, sheet: 1, jibHoist: 0, spinHoist: 0, jibPort: 0, jibStarboard: 0 }
  return { jib, spin, rig, sheets, trim, mesh: sheets.mesh }
}

// Three winches, the car and two blocks with pins precede the rope spans.
const PORT_CONTROL = 14
const STARBOARD_CONTROL = 15
const TAIL = 16
const PORT_CLEW = 25
const STARBOARD_CLEW = 28

function point(mesh: InstancedMesh, index: number, y = 0) {
  const matrix = new Matrix4()
  mesh.getMatrixAt(index, matrix)
  return new Vector3(0, y, 0).applyMatrix4(matrix)
}

it('turns each crank with its own haul, reverses on ease and skips idle uploads', () => {
  const { jib, spin, sheets, trim, mesh } = setup()
  const update = () => sheets.update(0, jib, spin, trim)
  update()
  const grips = [2, 5, 8]
  const initial = grips.map(i => point(mesh, i))
  const version = mesh.instanceMatrix.version
  update()
  expect(mesh.instanceMatrix.version).toBe(version)
  for (const [i, key] of (['sheet', 'jibPort', 'jibStarboard'] as const).entries()) {
    const eased = trim[key]
    trim[key] = key === 'sheet' ? 0.9 : 0.1
    update()
    for (const [j, grip] of grips.entries()) {
      if (i === j) expect(point(mesh, grip).z).toBeGreaterThan(initial[j].z)
      else expect(point(mesh, grip)).toEqual(initial[j])
    }
    trim[key] = eased
    update()
    expect(point(mesh, grips[i])).toEqual(initial[i])
  }
  sheets.dispose()
})

it('keeps the traveler abaft the cargo and the tackle attached throughout a gybe', () => {
  const { jib, spin, rig, sheets, trim, mesh } = setup()
  expect(TRAVELER.z).toBeLessThan(CARGO_DECK.z - 0.59 - 0.1)
  expect(rig.boomZ - rig.boomLen).toBeCloseTo(TRAVELER.z - 0.1)
  for (const angle of [-SHEET_MAX, -0.5, 0, 0.5, SHEET_MAX]) {
    sheets.update(angle, jib, spin, trim)
    const car = point(mesh, 9)
    const lower = point(mesh, 10)
    const upper = point(mesh, 11)
    expect(car.z).toBeCloseTo(TRAVELER.z)
    expect(Math.abs(car.x)).toBeLessThanOrEqual(TRAVELER.limit)
    expect(car.x).toBeCloseTo(lower.x)
    if (angle !== 0) expect(car.x * angle).toBeLessThan(0)
    if (angle === 0) {
      expect(car.x).toBeCloseTo(0)
      expect(upper.z).toBeCloseTo(TRAVELER.z)
    }
    expect(upper.x).toBeCloseTo(-Math.sin(angle) * (rig.boomZ - TRAVELER.z))
    expect(upper.z).toBeCloseTo(rig.boomZ - Math.cos(angle) * (rig.boomZ - TRAVELER.z))
    expect(upper.y).toBeCloseTo(rig.boomY - 0.14)
    expect(point(mesh, TAIL, -0.5).distanceTo(lower)).toBeLessThan(0.003)
    expect(point(mesh, TAIL, 0.5).distanceTo(TRAVELER.turn)).toBeLessThan(0.003)
    for (const i of [17, 20]) {
      expect(point(mesh, i, -0.5).distanceTo(lower)).toBeLessThan(0.1)
      expect(point(mesh, i + 2, 0.5).distanceTo(upper)).toBeLessThan(0.1)
    }
  }
  sheets.dispose()
})

it('takes up one traveler control as the other pays out below the mainsheet', () => {
  const { sheets, trim, jib, spin, mesh } = setup()
  let previousPort = 0
  let previousStarboard = Infinity
  for (const boom of [-SHEET_MAX, 0, SHEET_MAX]) {
    sheets.update(boom, jib, spin, trim)
    const car = point(mesh, 9)
    for (const i of [PORT_CONTROL, STARBOARD_CONTROL]) {
      const side = i === PORT_CONTROL ? 1 : -1
      const start = point(mesh, i, -0.5)
      const stop = point(mesh, i, 0.5)
      expect(start.x).toBeCloseTo(car.x + side * 0.095)
      expect(start.z).toBeCloseTo(car.z)
      expect(stop.x).toBeCloseTo(side * TRAVELER.turn.x)
      expect(stop.z).toBeCloseTo(car.z)
      expect(start.y).toBeCloseTo(stop.y)
      expect(start.y).toBeGreaterThan(TRAVELER.railY)
      expect(start.y).toBeLessThan(point(mesh, TAIL).y)
    }
    const port = point(mesh, PORT_CONTROL, -0.5).distanceTo(point(mesh, PORT_CONTROL, 0.5))
    const starboard = point(mesh, STARBOARD_CONTROL, -0.5).distanceTo(point(mesh, STARBOARD_CONTROL, 0.5))
    expect(port).toBeGreaterThan(previousPort)
    expect(starboard).toBeLessThan(previousStarboard)
    previousPort = port
    previousStarboard = starboard
  }
  sheets.dispose()
})

it('uses the same natural rope on the traveler, tackle and both headsail sheets', () => {
  const { sheets, mesh } = setup()
  const rope = new Color(...ROPE)
  const color = new Color()
  for (let i = PORT_CONTROL; i < mesh.count; i++) {
    mesh.getColorAt(i, color)
    expect(color.getHex()).toBe(rope.getHex())
  }
  sheets.dispose()
})

it('tracks both sheets on the fluttering, partly furled jib', () => {
  const { jib, spin, sheets, trim, mesh } = setup()
  trim.jibHoist = 0.6
  for (const angle of [-1, 1]) {
    poseJib(jib, jibFrame(), angle, trim.jibHoist, 0.8, 2)
    sheets.update(angle, jib, spin, trim)
    const clew = new Vector3().fromBufferAttribute(jib.geometry.attributes.position, 5)
    for (const i of [PORT_CLEW, STARBOARD_CLEW]) expect(point(mesh, i, 0.5).distanceTo(clew)).toBeLessThan(0.003)
  }
  trim.jibHoist = 0
  sheets.update(0, jib, spin, trim)
  expect(mesh.count).toBe(23)
  sheets.dispose()
})

it('leads the spinnaker to separate corners and accepts remote angles without controls', () => {
  const { jib, spin, sheets, mesh } = setup()
  const ship = { clew: 0.4, jibHoist: 0, spinHoist: 0.8 }
  poseSpin(spin, spinFrame(), ship.clew, 0.7, ship.spinHoist, 0.5, 3)
  sheets.update(-0.5, jib, spin, ship)
  expect(mesh.count).toBe(STARBOARD_CLEW + 1)
  const foot = spin.geometry.attributes.position
  expect(point(mesh, PORT_CLEW, 0.5).distanceTo(new Vector3().fromBufferAttribute(foot, 0))).toBeLessThan(0.003)
  expect(point(mesh, STARBOARD_CLEW, 0.5).distanceTo(new Vector3().fromBufferAttribute(foot, 5))).toBeLessThan(0.003)
  expect(mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true)
  sheets.dispose()
})
