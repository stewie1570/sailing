import { hullImpact } from '../../audio/sound'
import { useMemo, useRef } from 'react'
import type { MapData } from '../../map/mapData'
import { MAX_SAILORS } from '../../net/protocol'
import { eachFreshShip, myPlayerId } from '../../net/session'
import { QUALITY_PRESETS, useQuality } from '../quality'
import { type ColliderWorld, blocked, colliderWorld, hitsTerrain, hullClearance, hullOverlap, hullPenetration } from './collision'
import type { BoatShape } from './geometry'
import { dockContact } from './dockContact'
import type { DockingStatus } from './docking'
import { clearDiveCeiling, diveHeight, integrate, type Pose } from './physics'
import {
  beginSink, clearWreck, decideRam, freshWreck, holdStill, noteClaim,
  RESPAWN_SAFE_MS, resumeBerth, stepWreck, type RamContact,
} from './ram'
import { hullShape } from './shapes'
import { publishTelemetry } from './telemetry'
import type { VesselKind } from './vessel'

/** Each local hull supplies its own drive step. All use the same contact and respawn rules. */
export function useLocalHull(map: MapData, origin: Pose, kind: VesselKind, shared?: ColliderWorld) {
  const quality = useQuality()
  const preset = QUALITY_PRESETS[quality]
  const world = useMemo(
    () => shared ? { ...shared, shape: hullShape(kind) } : colliderWorld(map, preset.terrainSegments, preset.treeFraction, hullShape(kind)),
    [map, preset.terrainSegments, preset.treeFraction, kind, shared],
  )
  const pose = useMemo<Pose>(() => ({ ...origin }), [origin])
  const wreckRef = useRef(freshWreck())
  const fleetRef = useRef<(RamContact & { heave: number; kind: string; sunk: number })[]>([])

  function stepHull(
    time: number, delta: number, follow: { yaw: number }, docking: DockingStatus,
    advance: (pose: Pose, dt: number) => void,
    dive?: { depth: number; down: number; landed: boolean },
    yacht?: Pose,
    yachtShape?: BoatShape,
  ) {
    if (dive) dive.landed = false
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
      const fleet = fleetRef.current
      let fleetCount = 0
      eachFreshShip((ship) => {
        if (ship.carrier || fleetCount >= MAX_SAILORS * 2) return
        const other = fleet[fleetCount++] ??= {
          id: '', x: 0, z: 0, yaw: 0, speed: 0, heave: 0, sinking: false, ram: '', kind: 'sail', sunk: 0, pushed: false,
        }
        other.id = ship.playerId
        other.x = ship.x
        other.z = ship.z
        other.yaw = ship.yaw
        other.speed = ship.speed || 0
        other.sinking = ship.sink > 0.35
        other.ram = ship.ram || ''
        other.kind = ship.kind ?? 'sail'
        other.heave = diveHeight(ship.x, ship.z, time, ship.depth) - (ship.sink || 0)
        other.pushed = false
      })
      fleet.length = fleetCount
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
      const yachtY = yacht ? diveHeight(yacht.x, yacht.z, time) : 0
      const height = (x: number, z: number) => diveHeight(x, z, time, dive?.depth)
      const hitsYacht = yacht && ((x: number, z: number, yaw: number, heave: number) =>
        hullPenetration(world.shape, x, z, yaw, heave, yacht.x, yacht.z, yacht.yaw, yachtY,
          0.001, yachtShape ?? hullShape('eclipse')) > 0)
      const hit = (x: number, z: number, yaw: number, probe = false, depth = dive?.depth) => {
        const heave = diveHeight(x, z, time, depth)
        if (blocked(world, x, z, yaw, heave)) return true
        if (hitsYacht?.(x, z, yaw, heave)) return true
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
      if (dive && yacht && dive.depth > 1.5) {
        clearDiveCeiling(dive, depth => hit(pose.x, pose.z, pose.yaw, true, depth))
      }
      // Resolve vertical travel at the previous XZ before the planar sweep.
      // This also stops an ascent beneath a ship or pontoon.
      const drive = !dive ? advance : (body: Pose, dt: number) => {
        const { x, z, yaw } = body
        const before = dive.depth
        advance(body, dt)
        if (dive.depth !== before && hit(x, z, yaw, true)) {
          // Record contact before rolling back the blocked step. Hovering,
          // hitting a hull or surfacing under a dock is not a landing.
          if (dive.depth > before && hitsTerrain(world.terrain, world.shape, x, z, yaw, height(x, z))) {
            dive.landed = true
          }
          hullImpact(Math.abs(dive.down))
          dive.depth = before
          dive.down = 0
        }
      }
      integrate(pose, delta, hit, drive,
        (x, z, yaw) => hullOverlap(world, x, z, yaw, height(x, z)),
        kind === 'motor' && !docking ? undefined : dockContact(kind, world, height, hitsYacht),
        hullImpact,
      )
      if (fleetCount > 0) {
        const here = diveHeight(pose.x, pose.z, time, dive?.depth)
        const decision = decideRam(
          myPlayerId(),
          { x: pose.x, z: pose.z, yaw: pose.yaw, speed: boatHit ? ramSpeed : pose.speed },
          fleet,
          performance.now() < wreck.safeUntil,
          (other, limit) => hullClearance(
            world.shape, pose.x, pose.z, pose.yaw, here,
            other.x, other.z, other.yaw, other.heave,
            hullShape(other.kind), limit,
          ),
        )
        if (decision.sink) {
          hullImpact(3)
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
