import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { MapData } from '../../map/mapData'
import { dockBoxes, dockPiles, type DockBox, type DockPile } from '../harborLayout'
import { FERRY_MOORING_LEADS } from './ferryGeometry'
import { MOTOR_LEADS } from './motorGeometry'
import { MOORING_LEADS } from './geometry'
import type { Pose } from './physics'
import type { VesselKind } from './vessel'

type Location = Pick<Pose, 'x' | 'z' | 'yaw'>

/** The two rail posts nearest the dock face. Bow-in and stern-in get a
 * pair across the end instead of a line running the length of the deck. */
function tiePoints(dock: DockBox, piles: DockPile[], pose: Location, kind: VesselKind) {
  const c = Math.cos(pose.yaw)
  const s = Math.sin(pose.yaw)
  const dc = Math.cos(dock.rotationY)
  const ds = Math.sin(dock.rotationY)
  // At a ferry ramp the piles are on the walls flanking the slip. The back
  // row on the quay would pull the lines across the vehicle deck.
  const terminal = kind === 'ferry' && dock.kind === 'deck' ? dock.ferryTerminal : undefined
  const candidates = piles.filter((p) => terminal
    ? p.dock.ferryTerminal === terminal && p.dock.kind === 'finger'
    : p.dock === dock)
  const posts = kind === 'ferry' ? FERRY_MOORING_LEADS : kind === 'motor' ? MOTOR_LEADS : MOORING_LEADS
  const leads = posts.map((lead) => {
    const x = pose.x + lead.x * c + lead.z * s
    const z = pose.z - lead.x * s + lead.z * c
    const dx = x - dock.x
    const dz = z - dock.z
    const gap = Math.hypot(
      Math.max(0, Math.abs(dx * dc - dz * ds) - dock.length / 2),
      Math.max(0, Math.abs(dx * ds + dz * dc) - dock.thickness / 2),
    )
    return { lead, x, z, gap }
  })
  return leads.sort((a, b) => a.gap - b.gap).slice(0, 2).flatMap(({ lead, x, z }) => {
    let pile: DockPile | null = null
    let best = Infinity
    for (const p of candidates) {
      const dx = p.x - x
      const dz = p.z - z
      // Each rope must run outboard from its own rail, even off-centre in a slip.
      if (terminal && (dx * c - dz * s) * lead.x <= 0) continue
      const distance = dx * dx + dz * dz
      if (distance < best) {
        best = distance
        pile = p
      }
    }
    return pile ? [{ lead, pile }] : []
  })
}

const SEGMENTS = 6
const UP = new THREE.Vector3(0, 1, 0)
const ROLL = new THREE.Vector3(0, 0, 1)

/** One draw for both ropes. The parent follows the hull's yaw and heave. */
export function createMooringLines(map: MapData, kind: VesselKind = 'sail') {
  const docks = dockBoxes(map)
  const piles = dockPiles(docks)
  const radius = kind === 'ferry' ? 0.065 : 0.035
  const mesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(radius, radius, 1, 6),
    new THREE.MeshLambertMaterial({ color: 0xffcf82 }),
    2 * SEGMENTS,
  )
  mesh.frustumCulled = false
  mesh.visible = false
  const start = new THREE.Vector3()
  const end = new THREE.Vector3()
  const prev = new THREE.Vector3()
  const next = new THREE.Vector3()
  const axis = new THREE.Vector3()
  const segment = new THREE.Object3D()
  let tied: DockBox | null = null
  let points: ReturnType<typeof tiePoints> = []

  function update(dock: DockBox | null, pose: Location, heave: number, heel: number) {
    if (dock !== tied) {
      tied = dock
      points = dock ? tiePoints(dock, piles, pose, kind) : []
      mesh.count = points.length * SEGMENTS
    }
    mesh.visible = points.length > 0
    if (!mesh.visible) return
    let index = 0
    for (const { lead, pile } of points) {
      start.copy(lead).applyAxisAngle(ROLL, heel)
      end.set(pile.x - pose.x, pile.y + pile.height * 0.55 - heave, pile.z - pose.z)
        .applyAxisAngle(UP, -pose.yaw)
      const sag = Math.min(0.28, 0.03 * start.distanceTo(end))
      prev.copy(start)
      for (let i = 1; i <= SEGMENTS; i++) {
        const t = i / SEGMENTS
        next.lerpVectors(start, end, t)
        next.y -= 4 * sag * t * (1 - t)
        segment.position.lerpVectors(prev, next, 0.5)
        axis.subVectors(next, prev)
        segment.scale.y = axis.length() + 0.003
        segment.quaternion.setFromUnitVectors(UP, axis.normalize())
        segment.updateMatrix()
        mesh.setMatrixAt(index++, segment.matrix)
        prev.copy(next)
      }
    }
    mesh.instanceMatrix.needsUpdate = true
  }

  function dispose() {
    mesh.geometry.dispose()
    mesh.material.dispose()
    mesh.dispose()
  }

  return { docks, mesh, update, dispose }
}

export function useMooringLines(map: MapData, kind: VesselKind = 'sail') {
  const lines = useMemo(() => createMooringLines(map, kind), [map, kind])
  useEffect(() => lines.dispose, [lines])
  return lines
}
