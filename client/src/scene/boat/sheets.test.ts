import { Color, Matrix4, Vector3, type InstancedMesh } from 'three'
import { expect, it } from 'vitest'
import { buildJib, buildMainsail, buildSpin, jibFrame, poseJib, poseMainsail, poseSpin, rigFrame, spinFrame, CARGO_DECK, ROPE, SHEETS, TRAVELER } from './geometry'
import { SHEET_MAX, spinTrim } from './sail'
import { jibAllowances, jibSheetLength, jibSheetRoom } from './jibSheets'
import { getHelm, resetHelm, updateHelm } from './helm'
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
const PORT_GUY = 29
const STARBOARD_GUY = 32
const POLE = 35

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
    if (i === POLE) continue
    mesh.getColorAt(i, color)
    expect(color.getHex()).toBe(rope.getHex())
  }
  sheets.dispose()
})

it('tracks both sheets on the fluttering, partly furled jib', () => {
  const { jib, spin, sheets, trim, mesh } = setup()
  trim.jibHoist = 0.6
  for (const angle of [-1, 1]) {
    poseJib(jib, jibFrame(), angle, trim.jibHoist, 0.8, 2, angle)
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
  expect(mesh.count).toBe(POLE + 3)
  const foot = spin.geometry.attributes.position
  expect(point(mesh, PORT_CLEW, 0.5).distanceTo(new Vector3().fromBufferAttribute(foot, 0))).toBeLessThan(0.003)
  expect(point(mesh, STARBOARD_CLEW, 0.5).distanceTo(new Vector3().fromBufferAttribute(foot, 5))).toBeLessThan(0.003)
  expect(mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true)
  sheets.dispose()
})

it('limits each jib sheet by its own pulley and takes up line as the jib furls', () => {
  const { sheets, jib, spin, trim, mesh } = setup()
  for (const side of [-1, 1]) {
    const lead = side < 0 ? SHEETS.port.lead : SHEETS.starboard.lead
    const line = side < 0 ? PORT_CLEW : STARBOARD_CLEW
    for (const h of [0.4, 1]) {
      trim.jibHoist = h
      let last = Infinity
      for (const haul of [0.5, 0.8, 0.95, 1]) {
        trim.jibPort = side < 0 ? haul : 0
        trim.jibStarboard = side > 0 ? haul : 0
        const limits = jibAllowances(trim.jibPort, trim.jibStarboard)
        const angle = side < 0 ? limits.min : limits.max
        poseJib(jib, jibFrame(), angle, h, 0, 0, side * Math.PI / 2)
        sheets.update(0, jib, spin, trim)
        const clew = point(mesh, line, 0.5)
        expect(clew.distanceTo(lead)).toBeLessThan(last)
        expect(Math.abs(clew.distanceTo(lead) - jibSheetLength(haul, h))).toBeLessThan(0.02)
        if (haul === 1) {
          expect(Math.abs(clew.x)).toBeLessThan(Math.abs(lead.x))
          expect(clew.z).toBeGreaterThan(lead.z)
          expect(limits.min).toBeCloseTo(limits.max)
        }
        last = clew.distanceTo(lead)
      }
    }
  }
  sheets.dispose()
})

it('stops at two taut jib sheets but allows independent guy and sheet travel', () => {
  resetHelm()
  updateHelm({ jib: 1, jibPort: 1 })
  // A controller reports both handles even when only one has moved.
  updateHelm({ jibPort: 1, jibStarboard: 1 })
  expect(getHelm().jibPort).toBe(1)
  expect(getHelm().jibStarboard).toBeCloseTo(jibSheetRoom(1))
  expect(getHelm().jibStarboard).toBeGreaterThan(0)
  updateHelm({ jibPort: 0, jibStarboard: 0 })
  updateHelm({ jibPort: 1, jibStarboard: 1 })
  expect(getHelm().jibPort).toBeCloseTo(getHelm().jibStarboard)
  const angles = jibAllowances(getHelm().jibPort, getHelm().jibStarboard)
  expect(angles.min).toBeCloseTo(0)
  expect(angles.max).toBeCloseTo(0)
  updateHelm({ jib: 0 })
  updateHelm({ spin: 1, jibPort: 1, jibStarboard: 1 })
  expect(getHelm().jibPort).toBe(1)
  expect(getHelm().jibStarboard).toBe(1)
  resetHelm()
})

it('keeps a rigid pole on the weather guy, dips it on a gybe and stows it with the kite', () => {
  const { sheets, jib, spin, mesh, trim } = setup()
  const frame = spinFrame()
  trim.spinHoist = 0.8
  trim.jibPort = 0.65
  trim.jibStarboard = 0.65
  const { center, half } = spinTrim(trim.jibPort, trim.jibStarboard, -1)
  poseSpin(spin, frame, center, half, trim.spinHoist, 0, 0)
  let low = Infinity
  for (const side of [-1, 1]) {
    for (let i = 0; i < 60; i++) {
      sheets.update(0, jib, spin, trim, side, 1 / 30)
      const jaw = point(mesh, POLE, 0.5)
      low = Math.min(low, jaw.y)
      expect(point(mesh, POLE, -0.5).distanceTo(jaw)).toBeCloseTo(frame.reach + 0.004, 4)
      for (const support of [POLE + 1, POLE + 2]) {
        expect(point(mesh, support, 0.5).distanceTo(jaw)).toBeLessThan(0.005)
      }
    }
    const guy = side < 0 ? PORT_GUY : STARBOARD_GUY
    const sheet = side < 0 ? STARBOARD_CLEW : PORT_CLEW
    const weather = side < 0 ? SHEETS.port : SHEETS.starboard
    const lee = side < 0 ? SHEETS.starboard : SHEETS.port
    expect(point(mesh, POLE, 0.5).distanceTo(point(mesh, guy + 2, 0.5))).toBeLessThan(0.005)
    expect(point(mesh, POLE, -0.5).distanceTo(frame.mast)).toBeLessThan(0.003)
    expect(point(mesh, guy, -0.5).distanceTo(weather.guy)).toBeLessThan(0.003)
    expect(point(mesh, sheet - 2, -0.5).distanceTo(lee.sheet)).toBeLessThan(0.003)
    const version = mesh.instanceMatrix.version
    sheets.update(0, jib, spin, trim, side)
    expect(mesh.instanceMatrix.version).toBe(version)
  }
  expect(low).toBeLessThan(frame.mast.y - 0.5)
  trim.spinHoist = 0
  sheets.update(0, jib, spin, trim)
  expect(mesh.count).toBe(23)
  sheets.dispose()
})

it('keeps moving cloth and sheet ends inside their culling bounds on either tack', () => {
  const { jib, spin, sheets, trim, mesh } = setup()
  const main = buildMainsail()
  const v = new Vector3()
  for (const side of [-1, 1]) {
    for (const hoist of [0.1, 1]) {
      const angle = side * SHEET_MAX
      poseMainsail(main, angle, hoist, 1, side, 14, 0.1)
      poseJib(jib, jibFrame(), angle, hoist, 0.4, 2, side)
      poseSpin(spin, spinFrame(), angle, 1.2, hoist, 0.2, 2)
      for (const sail of [main, jib, spin]) {
        expect(sail.frustumCulled).toBe(true)
        const { position } = sail.geometry.attributes
        const sphere = sail.geometry.boundingSphere!
        let farthest = 0
        for (let i = 0; i < position.count; i++) {
          farthest = Math.max(farthest, v.fromBufferAttribute(position, i).distanceTo(sphere.center))
        }
        expect(farthest).toBeLessThanOrEqual(sphere.radius)
      }
      sheets.update(angle, jib, spin, { ...trim, spinHoist: hoist }, side)
      expect(mesh.frustumCulled).toBe(true)
      for (let i = 0; i < mesh.count; i++) {
        for (const y of [-0.5, 0.5]) expect(mesh.boundingSphere!.containsPoint(point(mesh, i, y))).toBe(true)
      }
    }
  }
  sheets.dispose()
})
