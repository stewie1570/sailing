import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import type { Points, Vector3 } from 'three'
import type { MapData } from '../../map/mapData'
import type { ShipMessage, ShipVisual } from '../../net/protocol'
import { eachFreshShip, myPlayerId, noteLocalShip, remoteShip, shipIsFresh } from '../../net/session'
import { clearChaseBody, publishChaseBody } from '../cameraClip'
import { applyCameraNudge, stepChaseCamera } from '../cameraDrive'
import { useRunningLights } from '../navigationLights'
import { transfer } from './cradle'
import { dockingTimer } from './docking'
import { actual, bridge, bridgeCamera, cradle, dive, resetExpedition, sub } from './expeditionControls'
import { diveOrders, stepEclipse, stepTriton, triton } from './expeditionDynamics'
import { buildEclipse, buildTriton, expeditionLights } from './expeditionGeometry'
import { chaseYaw } from './physics'
import { activeClaim, holdStill } from './ram'
import { makeNameSprite, retitle } from './RemoteBoat'
import { enginesRunning, publishTelemetry } from './telemetry'
import { useHullMotion } from './useHullMotion'
import { useLocalHull } from './useLocalHull'
import { useRemotePose } from './useRemotePose'
import { vesselView, type ExpeditionKind } from './vessel'
import { waveMotion } from './waves'
import { getWind } from './wind'

type Props = { map: MapData; slot: number }

function useModel(map: MapData, kind: ExpeditionKind) {
  const motion = useHullMotion(map, kind)
  const timer = useMemo(() => dockingTimer(kind), [kind])
  const hull = useMemo(() => kind === 'eclipse' ? buildEclipse() : buildTriton(), [kind])
  const lights = useRunningLights(hull, expeditionLights[kind])
  useEffect(() => () => {
    hull.geometry.dispose()
    hull.material.dispose()
  }, [hull])
  const { attitude, lines } = motion
  const model = <><group ref={attitude}><primitive object={hull} /></group>
    <primitive object={lines.mesh} /></>
  return { ...motion, timer, lights, model }
}

export function Eclipse(props: Props) {
  return <LocalExpedition {...props} kind="eclipse" />
}

export function Triton(props: Props) {
  return <LocalExpedition {...props} kind="triton" />
}

const bare = { hoist: 0, boom: 0, jibHoist: 0, clew: 0, vane: 0, luff: 0, jibLuff: 0, spinHoist: 0, spinLuff: 0 }

function LocalExpedition({ kind, map, slot }: Props & { kind: ExpeditionKind }) {
  const { pose, origin, world, wreckRef, stepHull } = useLocalHull(map, slot, kind)
  const { model, lights, lines, timer, rideWaves, group, attitude, wash } = useModel(map, kind)
  const camera = useThree(s => s.camera)
  const controls = useThree(s => s.controls) as { target: Vector3 } | null
  const follow = useRef({ x: pose.x, y: 0, z: pose.z, yaw: pose.yaw })
  const look = useMemo(() => ({ x: 0, y: vesselView(kind).look, z: 0 }), [kind])
  const fleetRef = useRef<ShipMessage[]>([])
  const size = useThree(s => s.size)
  // Keep the vessel above the controls on a portrait phone. The wings
  // already look down, so shift them less to leave the horizon visible.
  useEffect(() => {
    if (size.width > 500 || size.width >= size.height || !('setViewOffset' in camera)) return
    camera.setViewOffset(size.width, size.height, 0, size.height * 0.24, size.width, size.height)
    return () => camera.clearViewOffset()
  }, [camera, size])
  const diving = kind === 'triton'

  useEffect(() => () => {
    clearChaseBody()
    resetExpedition()
  }, [])

  useFrame((state, delta) => {
    const time = state.clock.elapsedTime
    const wreck = wreckRef.current
    const underway = wreck.phase === 'sail'
    if (diving && underway) {
      const fleet = fleetRef.current
      fleet.length = 0
      eachFreshShip(s => fleet.push(s))
      const riding = sub.carrier
      cradle.action = transfer(sub, pose, origin, fleet, myPlayerId(), world, time, cradle.request)
      cradle.request = undefined
      if (sub.carrier && !riding) Object.assign(dive, diveOrders())
    }

    const enabled = underway && !sub.carrier && (!diving || sub.depth === 0)
    const powered = diving
      ? !!(dive.ahead || dive.turn || dive.up || dive.ballast || sub.ballast > triton.neutral || dive.depthTarget !== null || dive.headingTarget !== null)
      : !!(bridge.port || bridge.starboard || bridge.bow || bridge.pod) ||
        enginesRunning(actual.port, actual.starboard) || enginesRunning(actual.bow, actual.pod)
    const status = timer(time, enabled ? lines.docks : [], pose, powered, false)
    const wind = getWind()
    const wave = diving && sub.depth < 2 ? waveMotion(kind, pose, time, wind, -map.heightAt(pose.x, pose.z)) : undefined
    if (sub.carrier) publishTelemetry(pose)
    else stepHull(time, delta, follow.current, status, (p, dt) => {
      if (status?.state === 'moored') holdStill(p)
      else if (diving) stepTriton(p, sub, dive, dt, undefined, wave)
      else stepEclipse(p, actual, bridge, dt, { time, wind })
    }, diving ? sub : undefined)
    if (!underway && wreck.phase === 'sail') resetExpedition()
    const dock = status?.state === 'moored' ? status.dock : null
    const systems: Partial<ShipVisual> = diving
      ? { depth: sub.depth, pitch: sub.pitch, roll: sub.roll, carrier: sub.carrier }
      : { bowThrust: actual.bow, sternAz: actual.az, sternThrust: actual.pod }
    const drive = diving ? sub : actual
    noteLocalShip({
      ...bare, ...systems, kind, x: pose.x, z: pose.z, yaw: pose.yaw, speed: pose.speed, sway: pose.sway,
      port: drive.port, starboard: drive.starboard, rudder: actual.rudder,
      sink: wreck.depth, ram: activeClaim(wreck, performance.now()),
    })
    if (!diving) wash.yacht(pose, time, actual.port, actual.starboard, actual.az, actual.pod, actual.bow)
    const y = rideWaves(pose, time, wreck.depth, dock, 0, 0, diving ? sub : undefined)
    lights(enabled && !dock ? 'power' : 'off')
    let bridgeEye: Vector3 | undefined
    if (controls?.target) {
      const prev = follow.current
      const yaw = chaseYaw(prev.yaw, pose.yaw, delta)
      const aim = stepChaseCamera(camera.position, prev, pose, y, yaw, look, look)
      controls.target.set(aim.x, aim.y, aim.z)
      applyCameraNudge(camera, controls.target, vesselView(kind).minDistance)
      if (!diving) {
        bridgeEye = bridgeCamera.step(camera.position, controls.target, yaw, underway)
        if ('setViewOffset' in camera && camera.view?.enabled) {
          const wing = bridgeCamera.active === 'port' || bridgeCamera.active === 'starboard'
          const offsetY = size.height * (wing ? 0.13 : 0.24)
          if (camera.view.offsetY !== offsetY) camera.setViewOffset(size.width, size.height, 0, offsetY, size.width, size.height)
        }
      }
      camera.lookAt(controls.target)
      Object.assign(prev, { x: pose.x, y, z: pose.z, yaw })
    }
    publishChaseBody({ x: pose.x, y, z: pose.z, yaw: pose.yaw, kind, shape: world.shape, world,
      bridge: bridgeEye && attitude.current
        ? { matrix: attitude.current.matrixWorld, orbitYaw: follow.current.yaw, eye: bridgeEye }
        : undefined,
      cabin: diving && underway && !sub.carrier && attitude.current
        ? { matrix: attitude.current.matrixWorld, orbitYaw: follow.current.yaw, depth: sub.depth }
        : undefined })
  })
  return <>
    <group ref={group}>{model}</group>
    {diving && <SuspendedParticles />}
  </>
}

/** A single small point cloud supplies motion cues away from the bottom.
 * Wrap the world positions around the camera, never the moving sub. */
function SuspendedParticles() {
  const cloud = useRef<Points>(null)
  const positions = useMemo(() => {
    const xyz = new Float32Array(520 * 3)
    let seed = 3300
    for (let i = 0; i < xyz.length; i++) {
      seed = (seed * 16807) % 2147483647
      xyz[i] = (seed / 2147483647 - 0.5) * 36
    }
    return xyz
  }, [])
  useFrame(({ camera }) => {
    const points = cloud.current
    if (!points) return
    points.visible = camera.position.y < -0.1
    if (!points.visible) return
    const buffer = points.geometry.attributes.position
    for (let i = 0; i < buffer.count; i++) {
      const x = buffer.getX(i), y = buffer.getY(i), z = buffer.getZ(i)
      const dx = Math.round((camera.position.x - x) / 36)
      const dy = Math.round((camera.position.y - y) / 36)
      const dz = Math.round((camera.position.z - z) / 36)
      if (dx || dy || dz) {
        buffer.setXYZ(i, x + dx * 36, y + dy * 36, z + dz * 36)
        buffer.needsUpdate = true
      }
    }
  })
  return <points ref={cloud} frustumCulled={false}>
    <bufferGeometry>
      <bufferAttribute attach="attributes-position" args={[positions, 3]} />
    </bufferGeometry>
    <pointsMaterial color="#b4f5fc" size={0.043} transparent opacity={0.38} depthWrite={false} />
  </points>
}

export function RemoteExpedition({ map, kind, playerId }: { map: MapData; kind: ExpeditionKind; playerId: string }) {
  const { group, lights, model, rideWaves, lines, timer, setVisible, wash } = useModel(map, kind)
  const interpolate = useRemotePose()
  const name = useRef('')
  const tag = useMemo(() => kind === 'eclipse' ? makeNameSprite('', 39, 30) : makeNameSprite('', 2, 4), [kind])
  useEffect(() => () => {
    tag.material.map?.dispose()
    tag.material.dispose()
  }, [tag])

  useFrame((state, delta) => {
    const ship = remoteShip(playerId)
    const fresh = !!ship && shipIsFresh(playerId)
    lights('off')
    setVisible(fresh)
    if (!fresh) return
    if (ship.name !== name.current) {
      name.current = ship.name
      retitle(tag, ship.name)
    }
    const time = state.clock.elapsedTime
    const pose = interpolate(ship, Math.min(delta, 0.1))
    const enabled = !ship.carrier && !ship.sink && !ship.depth
    const powered = enginesRunning(ship.port, ship.starboard) || enginesRunning(ship.bowThrust ?? 0, ship.sternThrust ?? 0)
    const status = timer(time, enabled ? lines.docks : [], { ...pose, yawRate: 0 }, powered, false)
    const dock = status?.state === 'moored' && !ship.speed && !ship.sway ? status.dock : null
    if (kind === 'eclipse') wash.yacht(pose, time, ship.port, ship.starboard, ship.sternAz ?? 0,
      ship.sternThrust ?? 0, ship.bowThrust ?? 0)
    rideWaves(pose, time, pose.sink, dock, 0, 0, kind === 'triton' ? { ...pose, carrier: ship.carrier } : undefined)
    lights(enabled && !dock ? 'power' : 'off')
  })

  return <group ref={group}>{model}<primitive object={tag} /></group>
}
