import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { BOOM_END_INSET, readClews, ROPE, SHEET_RADIUS, SHEETS, TRAVELER, type RigFrame } from './geometry'
import { JIB_SHEET_MAX, SHEET_MAX, SPIN_SHEET_MAX, type SailCommand } from './sail'

const UP = new THREE.Vector3(0, 1, 0)
const WINCH_PARTS = 3 // cap, crank and grip
const SEGMENTS = 3
const CAR = 3 * WINCH_PARTS
const LOWER_BLOCK = CAR + 1
const UPPER_BLOCK = CAR + 2
const TAIL = CAR + 3
const MAIN = CAR + 4
const PORT = MAIN + 2 * SEGMENTS
const STARBOARD = PORT + SEGMENTS
type Trim = SailCommand | { jibHoist: number; spinHoist: number; clew: number }

/** One draw in hull space. Keep the headsail spans last so they can be stowed together. */
export function createSheets(rig: RigFrame) {
  const mesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1, 1, 1, 6),
    new THREE.MeshLambertMaterial(),
    STARBOARD + SEGMENTS,
  )
  mesh.name = 'sheets'
  mesh.frustumCulled = false
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const part = new THREE.Object3D()
  const axis = new THREE.Vector3()
  const start = new THREE.Vector3()
  const end = new THREE.Vector3()
  const boomEnd = new THREE.Vector3()
  const portEnd = new THREE.Vector3()
  const starboardEnd = new THREE.Vector3()

  function place(index: number, radius: number, height: number) {
    part.scale.set(radius, height, radius)
    part.updateMatrix()
    mesh.setMatrixAt(index, part.matrix)
  }

  function span(index: number, radius: number) {
    part.position.lerpVectors(start, end, 0.5)
    axis.subVectors(end, start)
    const length = axis.length()
    part.quaternion.setFromUnitVectors(UP, axis.normalize())
    place(index, radius, length + 0.004)
  }

  const rope = new THREE.Color(...ROPE)
  const metal = new THREE.Color(0xdde3e8)
  const dark = new THREE.Color(0x344355)
  for (let i = TAIL; i < mesh.count; i++) mesh.setColorAt(i, rope)
  mesh.setColorAt(CAR, metal)
  mesh.setColorAt(LOWER_BLOCK, dark)
  mesh.setColorAt(UPPER_BLOCK, dark)

  function winch(index: number, base: THREE.Vector3) {
    const cap = index * WINCH_PARTS
    mesh.setColorAt(cap, dark)
    mesh.setColorAt(cap + 1, metal)
    mesh.setColorAt(cap + 2, dark)
    let lastHaul = -1
    return (haul: number) => {
      if (haul === lastHaul) return false
      lastHaul = haul
      // Absolute travel makes easing retrace the haul, even across dropped frames.
      const angle = -haul * 4.5 * Math.PI
      part.position.set(base.x, base.y + 0.19, base.z)
      part.quaternion.setFromAxisAngle(UP, angle)
      place(cap, 0.145, 0.065)
      start.set(base.x, base.y + 0.24, base.z)
      end.set(base.x + 0.23 * Math.cos(angle), start.y, base.z - 0.23 * Math.sin(angle))
      span(cap + 1, 0.027)
      part.position.copy(end)
      part.position.y += 0.055
      part.quaternion.identity()
      place(cap + 2, 0.038, 0.15)
      return true
    }
  }

  function run(line: number, lead: THREE.Vector3, point: THREE.Vector3, slack: number, offset = 0) {
    start.copy(lead)
    start.x += offset
    for (let i = 1; i <= SEGMENTS; i++) {
      const t = i / SEGMENTS
      end.lerpVectors(lead, point, t)
      end.x += offset
      end.y -= 4 * slack * t * (1 - t)
      span(line + i - 1, SHEET_RADIUS)
      start.copy(end)
    }
  }

  function headsail(index: number, line: number, { base, lead }: typeof SHEETS.port) {
    const turnWinch = winch(index, base)
    const lastPoint = new THREE.Vector3()
    return (haul: number, point: THREE.Vector3 | null) => {
      const turn = turnWinch(haul)
      if (!point) {
        lastPoint.set(0, 0, 0)
        return turn
      }
      if (!turn && point.distanceToSquared(lastPoint) < 1e-8) return false
      lastPoint.copy(point)
      run(line, lead, point, (1 - haul) * Math.min(0.16, 0.04 * lead.distanceTo(point)))
      return true
    }
  }

  const main = winch(0, SHEETS.main.base)
  const port = headsail(1, PORT, SHEETS.port)
  const starboard = headsail(2, STARBOARD, SHEETS.starboard)
  const car = TRAVELER.turn.clone()
  const reach = rig.boomLen - BOOM_END_INSET
  let lastBoom = NaN

  function mainsheet(boom: number, ease: number) {
    const turn = main(1 - ease)
    if (!turn && Math.abs(boom - lastBoom) < 1e-5) return false
    lastBoom = boom
    // Let the car follow the boom to leeward within the track stops.
    const swing = -Math.sin(boom)
    car.x = TRAVELER.limit * swing
    boomEnd.set(rig.boomX + reach * swing, rig.boomY - 0.14, rig.boomZ - reach * Math.cos(boom))
    start.set(car.x - 0.14, TRAVELER.railY + 0.08, car.z)
    end.set(car.x + 0.14, start.y, car.z)
    span(CAR, 0.085)
    part.rotation.set(Math.PI / 2, 0, 0)
    part.position.copy(car)
    place(LOWER_BLOCK, 0.105, 0.115)
    part.position.copy(boomEnd)
    place(UPPER_BLOCK, 0.105, 0.115)
    start.copy(car)
    end.copy(TRAVELER.turn)
    span(TAIL, SHEET_RADIUS)
    // Two parts of the tackle. Only the sheet paid out beyond the actual
    // swing can hang slack, even on a broad reach.
    const slack = Math.max(0, ease - Math.abs(boom) / SHEET_MAX) * 0.12
    run(MAIN, car, boomEnd, slack, -0.07)
    run(MAIN + SEGMENTS, car, boomEnd, slack, 0.07)
    return true
  }

  function update(boom: number, jib: THREE.Mesh, spin: THREE.Mesh, trim: Trim) {
    const kite = trim.spinHoist > trim.jibHoist
    const flying = Math.max(trim.jibHoist, trim.spinHoist || 0) > 0.02
    mesh.count = flying ? STARBOARD + SEGMENTS : PORT
    if (flying) readClews(kite ? spin : jib, kite, portEnd, starboardEnd)

    // Remote packets carry only angles. Estimate travel there without sending more data.
    const swing = 'clew' in trim ? THREE.MathUtils.clamp(trim.clew / (kite ? SPIN_SHEET_MAX : JIB_SHEET_MAX), -1, 1) : 0
    const ease = 'sheet' in trim ? trim.sheet : Math.min(1, Math.abs(boom) / SHEET_MAX)
    const movedMain = mainsheet(boom, ease)
    const movedPort = port('jibPort' in trim ? trim.jibPort : Math.max(0, -swing), flying ? portEnd : null)
    const movedStarboard = starboard('jibStarboard' in trim ? trim.jibStarboard : Math.max(0, swing), flying ? starboardEnd : null)
    if (movedMain || movedPort || movedStarboard) mesh.instanceMatrix.needsUpdate = true
  }

  function dispose() {
    mesh.geometry.dispose()
    mesh.material.dispose()
    mesh.dispose()
  }

  return { mesh, update, dispose }
}

export function useSheets(rig: RigFrame) {
  const sheets = useMemo(() => createSheets(rig), [rig])
  useEffect(() => sheets.dispose, [sheets])
  return sheets
}
