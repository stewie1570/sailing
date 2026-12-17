import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { readClews, SHEET_RADIUS, SHEETS, type RigFrame } from './geometry'
import { JIB_SHEET_MAX, SHEET_MAX, SPIN_SHEET_MAX, type SailCommand } from './sail'

const UP = new THREE.Vector3(0, 1, 0)
const WINCH_PARTS = 3 // cap, crank and grip
const SEGMENTS = 3
const FIRST_LINE = 3 * WINCH_PARTS
type Trim = SailCommand | { jibHoist: number; spinHoist: number; clew: number }

/** One draw in hull space. Keep the headsail spans last so they can be stowed together. */
export function createSheets(rig: RigFrame) {
  const mesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1, 1, 1, 6),
    new THREE.MeshLambertMaterial(),
    FIRST_LINE + 3 * SEGMENTS,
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

  function station(index: number, { base, lead, color }: typeof SHEETS.main) {
    const cap = index * WINCH_PARTS
    const line = FIRST_LINE + index * SEGMENTS
    const rope = new THREE.Color(...color)
    mesh.setColorAt(cap, new THREE.Color(0x344355))
    mesh.setColorAt(cap + 1, new THREE.Color(0xdde3e8))
    mesh.setColorAt(cap + 2, rope)
    for (let i = 0; i < SEGMENTS; i++) mesh.setColorAt(line + i, rope)

    let lastHaul = -1
    const lastPoint = new THREE.Vector3()
    return (haul: number, point: THREE.Vector3 | null) => {
      const turn = haul !== lastHaul
      if (turn) {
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
        lastHaul = haul
      }
      if (!point) {
        lastPoint.set(0, 0, 0)
        return turn
      }
      if (!turn && point.distanceToSquared(lastPoint) < 1e-8) return false
      lastPoint.copy(point)
      const slack = (1 - haul) * Math.min(0.16, 0.04 * lead.distanceTo(point))
      start.copy(lead)
      for (let i = 1; i <= SEGMENTS; i++) {
        const t = i / SEGMENTS
        end.lerpVectors(lead, point, t)
        end.y -= 4 * slack * t * (1 - t)
        span(line + i - 1, SHEET_RADIUS)
        start.copy(end)
      }
      return true
    }
  }

  const main = station(0, SHEETS.main)
  const port = station(1, SHEETS.port)
  const starboard = station(2, SHEETS.starboard)
  const reach = rig.boomLen * 0.6

  function update(boom: number, jib: THREE.Mesh, spin: THREE.Mesh, trim: Trim) {
    const kite = trim.spinHoist > trim.jibHoist
    const flying = Math.max(trim.jibHoist, trim.spinHoist || 0) > 0.02
    mesh.count = FIRST_LINE + (flying ? 3 : 1) * SEGMENTS
    if (flying) readClews(kite ? spin : jib, kite, portEnd, starboardEnd)
    boomEnd.set(rig.boomX - reach * Math.sin(boom), rig.boomY, rig.boomZ - reach * Math.cos(boom))

    // Remote packets carry only angles. Estimate travel there without sending more data.
    const swing = 'clew' in trim ? THREE.MathUtils.clamp(trim.clew / (kite ? SPIN_SHEET_MAX : JIB_SHEET_MAX), -1, 1) : 0
    const ease = 'sheet' in trim ? trim.sheet : Math.min(1, Math.abs(boom) / SHEET_MAX)
    const movedMain = main(1 - ease, boomEnd)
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
