import { useMemo, useRef } from 'react'
import type { MapData } from '../../map/mapData'
import { MAX_SAILORS } from '../../net/protocol'
import { eachFreshShip, myPlayerId } from '../../net/session'
import { QUALITY_PRESETS, useQuality } from '../quality'
import { type ColliderWorld, blocked, colliderWorld, hullClearance, hullOverlap, hullPenetration } from './collision'
import { dockContact } from './dockContact'
import type { DockingStatus } from './docking'
import { clearDiveCeiling, diveHeight, integrate, spawnPose, type Pose } from './physics'
import {
  beginSink, clearWreck, decideRam, freshWreck, holdStill, noteClaim,
  RAM_TOUCH, RESPAWN_SAFE_MS, resumeBerth, stepWreck, type RamContact,
} from './ram'
import { hullShape } from './shapes'
import { publishTelemetry } from './telemetry'
import type { VesselKind } from './vessel'

/** Each local hull supplies its own drive step. All use the same contact and respawn rules. */
export function useLocalHull(map: MapData, slot: number, kind: VesselKind, shared?: ColliderWorld) {
  const quality = useQuality()
  const preset = QUALITY_PRESETS[quality]
  const world = useMemo(
    () => shared ? { ...shared, shape: hullShape(kind) } : colliderWorld(map, preset.terrainSegments, preset.treeFraction, hullShape(kind)),
    [map, preset.terrainSegments, preset.treeFraction, kind, shared],
  )
  const origin = useMemo(() => spawnPose(map, slot, kind), [map, slot, kind])
  const pose = useMemo<Pose>(() => ({ ...origin }), [origin])
  const wreckRef = useRef(freshWreck())
  const fleetRef = useRef<{
    id: string
    x: number
    z: number
    yaw: number
    speed: number
    heave: number
    sink: number
    ram: string
    kind: string
    sunk: number
    pushed: boolean
  }[] | null>(null)

  function stepHull(
    time: number, delta: number, follow: { yaw: number }, docking: DockingStatus,
    advance: (pose: Pose, dt: number) => void,
    dive?: { depth: number; down: number },
    anchored?: Pose,
  ) {
    const wreck = wreckRef.current
    if (wreck.phase !== 'sail') {
      if (stepWreck(wreck, delta)) {
        resumeBerth(pose, origin)
        if (dive) dive.depth = dive.down = 0
        clearWreck(wreck)
        wreck.safeUntil = performance.now() + RESPAWN_SAFE_MS
        follow.yaw = origin.yaw
      }
    } else {
      // Other sailors are the authority for their own boats. This hull stops against
      // the pose they published, the way it stops against a dock. If a late packet
      // left us inside them, a move that climbs back out is still allowed. A bow
      // that drives into them names them; the named hull sinks and respawns.
      const fleet = fleetRef.current ??= Array.from({ length: MAX_SAILORS * 2 }, () => ({
        id: '', x: 0, z: 0, yaw: 0, speed: 0, heave: 0, sink: 0, ram: '', kind: 'sail', sunk: 0, pushed: false,
      }))
      let fleetCount = 0
      eachFreshShip((ship) => {
        if (ship.carrier || fleetCount >= fleet.length) return
        const other = fleet[fleetCount++]
        other.id = ship.playerId
        other.x = ship.x
        other.z = ship.z
        other.yaw = ship.yaw
        other.speed = ship.speed || 0
        other.sink = ship.sink || 0
        other.ram = ship.ram || ''
        other.kind = ship.kind ?? 'sail'
        other.heave = diveHeight(ship.x, ship.z, time, ship.depth) - other.sink
        other.pushed = false
      })
      const started = diveHeight(pose.x, pose.z, time, dive?.depth)
      for (let i = 0; i < fleetCount; i++) {
        const other = fleet[i]
        other.sunk = hullPenetration(
          world.shape, pose.x, pose.z, pose.yaw, started,
          other.x, other.z, other.yaw, other.heave,
          Infinity,
          hullShape(other.kind),
        )
      }
      let boatHit = false
      let ramSpeed = pose.speed
      const anchorY = anchored ? diveHeight(anchored.x, anchored.z, time) : 0
      const height = (x: number, z: number) => diveHeight(x, z, time, dive?.depth)
      const anchoredYacht = anchored && ((x: number, z: number, yaw: number, heave: number) =>
        hullPenetration(world.shape, x, z, yaw, heave, anchored.x, anchored.z, anchored.yaw, anchorY,
          0.001, hullShape('eclipse')) > 0)
      const hit = (x: number, z: number, yaw: number, probe = false, depth = dive?.depth) => {
        const heave = diveHeight(x, z, time, depth)
        if (blocked(world, x, z, yaw, heave)) return true
        if (anchoredYacht?.(x, z, yaw, heave)) return true
        for (let i = 0; i < fleetCount; i++) {
          const other = fleet[i]
          const pen = hullPenetration(
            world.shape, x, z, yaw, heave,
            other.x, other.z, other.yaw, other.heave,
            Math.max(other.sunk, 1e-4),
            hullShape(other.kind),
          )
          if (pen > 0 && pen > other.sunk - 0.001) {
            // Clearance samples must not count as driving into someone.
            if (!probe) {
              if (!boatHit) ramSpeed = pose.speed
              boatHit = true
              other.pushed = true
            }
            return true
          }
        }
        return false
      }
      if (dive && anchored && dive.depth > 1.5) {
        clearDiveCeiling(dive, depth => hit(pose.x, pose.z, pose.yaw, true, depth))
      }
      // Resolve vertical travel at the previous XZ before the planar sweep.
      // This also stops an ascent beneath a ship or pontoon.
      const drive = !dive ? advance : (body: Pose, dt: number) => {
        const { x, z, yaw } = body
        const before = dive.depth
        advance(body, dt)
        if (dive.depth !== before && hit(x, z, yaw, true)) {
          dive.depth = before
          dive.down = 0
        }
      }
      integrate(pose, delta, hit, drive,
        (x, z, yaw) => hullOverlap(world, x, z, yaw, height(x, z)),
        kind === 'motor' && !docking ? undefined : dockContact(kind, world, height, anchoredYacht),
      )
      if (fleetCount > 0) {
        const here = diveHeight(pose.x, pose.z, time, dive?.depth)
        const contacts: RamContact[] = []
        for (let i = 0; i < fleetCount; i++) {
          const other = fleet[i]
          const theirs = hullShape(other.kind)
          const reach = world.shape.radius + theirs.radius + RAM_TOUCH + 1.5
          let gap = Infinity
          if (!other.pushed) {
            const dx = other.x - pose.x
            const dz = other.z - pose.z
            if (dx * dx + dz * dz <= reach * reach) {
              gap = hullClearance(
                world.shape, pose.x, pose.z, pose.yaw, here,
                other.x, other.z, other.yaw, other.heave,
                theirs,
              )
            }
          }
          contacts.push({
            id: other.id,
            x: other.x,
            z: other.z,
            yaw: other.yaw,
            speed: other.speed,
            gap: other.pushed ? 0 : gap,
            pushed: other.pushed,
            ram: other.ram,
            sinking: other.sink > 0.35,
          })
        }
        const decision = decideRam(
          myPlayerId(),
          { x: pose.x, z: pose.z, yaw: pose.yaw, speed: boatHit ? ramSpeed : pose.speed },
          contacts,
          performance.now() < wreck.safeUntil,
        )
        if (decision.sink) {
          beginSink(wreck, map.heightAt(pose.x, pose.z) + (dive?.depth ?? 0))
          holdStill(pose)
        } else if (decision.claim) {
          noteClaim(wreck, decision.claim, performance.now())
        }
      }
    }
    if (wreck.phase !== 'sail') docking = null
    publishTelemetry(pose, docking)
    return docking
  }

  return { pose, origin, world, wreckRef, stepHull }
}
