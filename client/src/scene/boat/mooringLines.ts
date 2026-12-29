import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { MapData } from '../../map/mapData'
import { dockBoxes, dockPiles, type DockBox, type DockPile } from '../harborLayout'
import { FERRY_MOORING_LEADS } from './ferryGeometry'
import { MOTOR_LEADS } from './motorGeometry'
import { MOORING_LEADS } from './geometry'
import type { Pose } from './physics'
import { expeditionLeads } from './expeditionGeometry'
import { expedition, type VesselKind } from './vessel'

type Location = Pick<Pose, 'x' | 'z' | 'yaw'>

// First point where the horizontal run from a low cleat to its pile
// reaches timber. The cleat shifts as the boat pitches and rolls.
function plankEdge(x: number, z: number, pile: DockPile, docks: DockBox[], radius: number) {
  let first = 1
  for (const dock of docks) {
    if (dock.kind === 'mole') continue
    const c = Math.cos(dock.rotationY), s = Math.sin(dock.rotationY)
    const dx = x - dock.x, dz = z - dock.z
    const vx = pile.x - x, vz = pile.z - z
    let enter = 0, exit = first
    // Clip the line to the two slabs of this dock in its own frame.
    for (const [start, delta, half] of [
      [dx * c - dz * s, vx * c - vz * s, dock.length / 2 + radius],
      [dx * s + dz * c, vx * s + vz * c, dock.thickness / 2 + radius],
    ]) {
      if (Math.abs(delta) < 1e-8) {
        if (Math.abs(start) > half) exit = -1
        continue
      }
      const a = (-half - start) / delta, b = (half - start) / delta
      enter = Math.max(enter, Math.min(a, b))
      exit = Math.min(exit, Math.max(a, b))
    }
    if (enter <= exit) first = enter
  }
  return first
}

/** The two rail posts nearest the dock face. Bow-in and stern-in get a
 * pair across the end instead of a line running the length of the deck. */
function tiePoints(dock: DockBox, piles: DockPile[], pose: Location, kind: VesselKind, docks: DockBox[]) {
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
  const posts = expedition(kind) ? expeditionLeads[kind] :
    kind === 'ferry' ? FERRY_MOORING_LEADS : kind === 'motor' ? MOTOR_LEADS : MOORING_LEADS
  // Eclipse lies alongside. Use both forward and both aft leads on
  // the dock-facing rail, even when one end is still swinging in.
  const side = Math.sign((pose.x - dock.x) * ds + (pose.z - dock.z) * dc) * Math.sign(s * dc - c * ds)
  const leads = posts.filter(lead => kind !== 'eclipse' || (lead.x * side > 0 && lead.z !== 0)).map((lead) => {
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
  const selected = kind === 'eclipse' ? leads : leads.sort((a, b) => a.gap - b.gap).slice(0, 2)
  return selected.flatMap(({ lead, x, z }) => {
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
    if (!pile) return []
    // Keep just the decks within a rope length of the pile, allowing a
    // metre of movement at the cleat. Include crossing walkways.
    const anchor = pile
    const nearby = kind === 'motor' ? docks.filter(d =>
      Math.hypot(d.x - anchor.x, d.z - anchor.z) <= Math.hypot(d.length, d.thickness) / 2 + Math.sqrt(best) + 1,
    ) : null
    return [{ lead, pile, nearby }]
  })
}

const SEGMENTS = 6
const UP = new THREE.Vector3(0, 1, 0)

/** One draw for all ropes. The parent follows the hull's yaw and heave. */
export function createMooringLines(map: MapData, kind: VesselKind = 'sail') {
  const docks = dockBoxes(map)
  const piles = dockPiles(docks)
  const radius = kind === 'eclipse' ? 0.14 : kind === 'ferry' ? 0.065 : 0.035
  const mesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(radius, radius, 1, 6),
    new THREE.MeshLambertMaterial({ color: 0xffcf82 }),
    (kind === 'eclipse' ? 4 : 2) * SEGMENTS,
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

  function update(dock: DockBox | null, pose: Location, heave: number, deckMatrix?: THREE.Matrix4) {
    if (dock !== tied) {
      tied = dock
      points = dock ? tiePoints(dock, piles, pose, kind, docks) : []
      mesh.count = points.length * SEGMENTS
    }
    mesh.visible = points.length > 0
    if (!mesh.visible) return
    let index = 0
    for (const { lead, pile, nearby } of points) {
      start.copy(lead)
      if (deckMatrix) start.applyMatrix4(deckMatrix)
      const world = next.copy(start).applyAxisAngle(UP, pose.yaw)
      const edge = nearby ? plankEdge(pose.x + world.x, pose.z + world.z, pile, nearby, radius) : null
      const tieHeight = pile.height * (kind === 'motor' ? 0.85 : 0.55)
      end.set(pile.x - pose.x, pile.y + tieHeight - heave, pile.z - pose.z)
        .applyAxisAngle(UP, -pose.yaw)
      let sag = Math.min(0.28, 0.03 * start.distanceTo(end))
      // Take up slack smoothly as the cleat dips. If even a straight line
      // hits the dock, the lip supports the taut line at the first joint.
      const deck = pile.dock.y + pile.dock.height + radius + 0.01 - heave
      const clearance = edge === null ? Infinity : start.y + (end.y - start.y) * edge - deck
      if (edge !== null && edge > 0 && edge < 1 && clearance >= 0) {
        sag = Math.min(sag, clearance / (4 * edge * (1 - edge)))
      }
      prev.copy(start)
      for (let i = 1; i <= SEGMENTS; i++) {
        if (edge !== null && clearance < 0) {
          const t = (i - 1) / (SEGMENTS - 1)
          next.lerpVectors(start, end, edge + t * (1 - edge))
          next.y = deck + (end.y - deck) * t
        } else {
          const t = i / SEGMENTS
          next.lerpVectors(start, end, t)
          next.y -= 4 * sag * t * (1 - t)
        }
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
