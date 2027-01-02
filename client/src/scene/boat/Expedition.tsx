import { soundFrame } from '../../audio/sound'
import { disposeMesh } from './meshParts'
import { disposeNameSprite, makeNameSprite, retitle } from './nameSprite'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import type { Points, Vector3 } from 'three'
import type { MapData } from '../../map/mapData'
import type { ShipMessage } from '../../net/protocol'
import { eachFreshShip, noteLocalShip, remoteShip, shipIsFresh } from '../../net/session'
import { clearChaseBody, publishChaseBody } from '../cameraClip'
import { applyCameraNudge, stepChaseCamera } from '../cameraDrive'
import { stepYachtChallenge } from '../challenge'
import { useRunningLights } from '../navigationLights'
import { aft, anchorYacht, launchClear, launchReady, recoveryReady, stepCradle } from './cradle'
import { PickupMarker } from './PickupMarker'
import { useSternRig } from './useSternRig'
import { buildEclipseDrive } from './eclipseDrive'
import { dockingTimer, haulAlongside } from './docking'
import { actual, bridge, bridgeCamera, cradle, dive, resetExpedition, sub } from './expeditionControls'
import { bridgeOrders, diveOrders, stepEclipse, stepTriton, subState } from './expeditionDynamics'
import { buildEclipse, buildTriton, eclipseCameraShape, expeditionLights } from './expeditionGeometry'
import { chaseOffset, chaseYaw, rotateYaw } from './physics'
import { activeClaim, holdStill, resumeBerth } from './ram'
import { enginesRunning, publishTelemetry } from './telemetry'
import { useHullMotion } from './useHullMotion'
import type { GameStart } from '../spawn'
import { useLocalHull } from './useLocalHull'
import { useRemotePose } from './useRemotePose'
import { pilotExpedition, useVessel, vesselView, type ExpeditionKind } from './vessel'
import { waveMotion } from './waves'
import { getWind } from './wind'

function useModel(map: MapData, kind: ExpeditionKind) {
  const motion = useHullMotion(map, kind)
  const timer = useMemo(() => dockingTimer(kind), [kind])
  const hull = useMemo(() => kind === 'eclipse' ? buildEclipse() : buildTriton(), [kind])
  const drive = useMemo(() => kind === 'eclipse' ? buildEclipseDrive() : null, [kind])
  const lights = useRunningLights(hull, expeditionLights[kind])
  useEffect(() => () => {
    disposeMesh(hull)
    if (drive) disposeMesh(drive.mesh)
  }, [hull, drive])
  const { attitude, lines } = motion
  const model = <><group ref={attitude}><primitive object={hull} />{drive && <primitive object={drive.mesh} />}</group>
    <primitive object={lines.mesh} /></>
  return { ...motion, timer, lights, model, drive }
}

const bare = { hoist: 0, boom: 0, jibHoist: 0, clew: 0, vane: 0, luff: 0, jibLuff: 0, spinHoist: 0, spinLuff: 0 }

export function Eclipse({ map, spawn }: GameStart) {
  const yacht = useLocalHull(map, spawn, 'eclipse')
  const tenderStart = useMemo(() => ({ ...spawn, ...aft(spawn) }), [spawn])
  const tender = useLocalHull(map, tenderStart, 'triton', yacht.world)
  const { group, model, timer, lines, wash, rideWaves, waveRef, lights, attitude, drive } = useModel(map, 'eclipse')
  const rig = useSternRig()
  const away = useVessel() === 'triton'
  const camera = useThree(s => s.camera)
  const controls = useThree(s => s.controls) as { target: Vector3 } | null
  const follow = useRef({ x: yacht.pose.x, y: 0, z: yacht.pose.z, yaw: yacht.pose.yaw })
  const fleetRef = useRef<ShipMessage[]>([])
  const nextClearance = useRef(0)
  const station = useRef(bridgeCamera.active)
  const size = useThree(s => s.size)
  const portrait = size.width <= 500 && size.width < size.height
  useEffect(() => {
    if (!portrait || !('setViewOffset' in camera)) return
    camera.setViewOffset(size.width, size.height, 0, size.height * 0.24, size.width, size.height)
    return () => camera.clearViewOffset()
  }, [camera, size, portrait])

  useEffect(() => () => {
    clearChaseBody()
    resetExpedition()
    pilotExpedition('eclipse')
  }, [])

  useFrame((state, delta) => {
    const time = state.clock.elapsedTime
    const wind = getWind()
    const before = cradle.phase
    const ship = yacht.pose, boat = tender.pose
    if (before !== 'aboard') anchorYacht(cradle, ship)
    const afloat = yacht.wreckRef.current.phase === 'sail'
    const powered = !!(bridge.port || bridge.starboard || bridge.bow || bridge.pod) ||
      enginesRunning(actual.port, actual.starboard) || enginesRunning(actual.bow, actual.pod)
    const status = timer(time, afloat ? lines.docks : [], ship, powered, false)
    const dock = status?.state === 'moored' ? status.dock : null
    let tenderWave: ReturnType<typeof waveMotion> | undefined
    if (before === 'aboard') {
      yacht.stepHull(time, delta, follow.current, status, (p, dt) => {
        if (dock) {
          holdStill(p)
          haulAlongside(p, dock, dt)
        } else stepEclipse(p, actual, bridge, dt, { time, wind })
      })
      if (!afloat && yacht.wreckRef.current.phase === 'sail') resetExpedition()
      if (yacht.wreckRef.current.phase !== 'sail' || !launchReady(ship, powered)) {
        cradle.reason = 'Stop to launch'
        nextClearance.current = 0
      } else if (cradle.requested || time >= nextClearance.current) {
        // Keep the disabled state accurate while idle. Always recheck on a launch order.
        nextClearance.current = time + 0.5
        const site = aft(ship)
        site.yaw += Math.PI // Launch facing open water.
        const fleet = fleetRef.current
        fleet.length = 0
        eachFreshShip(s => fleet.push(s))
        cradle.reason = launchClear(tender.world, site, fleet, time) ? '' : 'Stern blocked'
        if (cradle.requested && !cradle.reason) {
          anchorYacht(cradle, ship)
          // Keep the pod and rudders where the skipper left them during the dive.
          const parked = { ...bridgeOrders(), az: actual.az, rudder: actual.rudder }
          Object.assign(bridge, parked)
          Object.assign(actual, parked)
          station.current = bridgeCamera.active
          bridgeCamera.reset()
          cradle.home = site
          resumeBerth(boat, site)
          resumeBerth(tender.origin, site)
        }
      }
    } else if (before === 'away') {
      tenderWave = sub.depth < 2 ? waveMotion('triton', boat, time, wind, -map.heightAt(boat.x, boat.z)) : undefined
      const sinking = tender.wreckRef.current.phase !== 'sail'
      tender.stepHull(time, delta, follow.current, null, (p, dt) => stepTriton(p, sub, dive, dt, undefined, tenderWave), sub, ship)
      if (sinking && tender.wreckRef.current.phase === 'sail') {
        Object.assign(dive, diveOrders())
        Object.assign(sub, subState())
      }
    } else publishTelemetry(ship)

    stepCradle(cradle, Math.min(delta, 0.5), boat, sub,
      tender.wreckRef.current.phase === 'sail' && recoveryReady(boat, sub, dive))
    const phase = cradle.phase
    const diving = phase === 'away'
    const lifting = phase === 'launching' || phase === 'recovering'
    if (phase !== before) {
      if (phase === 'recovering') holdStill(boat)
      if (phase === 'aboard') {
        Object.assign(dive, diveOrders())
        Object.assign(sub, subState())
        bridgeCamera.request = station.current
      }
      pilotExpedition(diving ? 'triton' : 'eclipse')
    }

    const wreck = yacht.wreckRef.current
    const subWreck = tender.wreckRef.current
    if (wreck.phase === 'sail' && subWreck.phase === 'sail') {
      stepYachtChallenge({ ship, dock, cradle: phase, tender: boat, landed: sub.landed })
    }
    const payload = phase === 'aboard' ? undefined : {
      x: boat.x, z: boat.z, yaw: boat.yaw, speed: boat.speed, sway: boat.sway, travel: cradle.travel,
      depth: sub.depth, pitch: sub.pitch, roll: sub.roll, port: sub.port, starboard: sub.starboard, sink: subWreck.depth,
    }
    noteLocalShip({
      ...bare, kind: 'eclipse', x: ship.x, z: ship.z, yaw: ship.yaw, speed: ship.speed, sway: ship.sway,
      port: actual.port, starboard: actual.starboard, rudder: actual.rudder,
      bowThrust: actual.bow, sternAz: actual.az, sternThrust: actual.pod, tender: payload,
      sink: wreck.depth, ram: activeClaim(diving ? subWreck : wreck, performance.now()),
    })
    drive?.update(delta, actual.port, actual.starboard, actual.rudder, actual.az, actual.pod, actual.bow)
    wash.yacht(ship, time, actual.port, actual.starboard, actual.az, actual.pod, actual.bow)
    const surface = rideWaves(ship, time, wreck.depth, dock)
    if (diving) {
      soundFrame({
        kind: 'triton', time, pose: boat, wave: tenderWave, wreck: subWreck.phase !== 'sail', depth: sub.depth,
        first: Math.max(Math.abs(sub.port), Math.abs(sub.slide)),
        second: Math.max(Math.abs(sub.starboard), Math.abs(sub.lift)),
      })
    } else {
      soundFrame({
        kind: 'eclipse', time, pose: ship, wave: waveRef.current, wreck: wreck.phase !== 'sail',
        first: Math.max(Math.abs(actual.port), Math.abs(actual.bow)),
        second: Math.max(Math.abs(actual.starboard), Math.abs(actual.pod)),
      })
    }
    lights(!afloat || dock ? 'off' : cradle.anchor ? 'anchor' : 'power')
    rig.update(attitude.current, ship.yaw, payload, time)

    if (!controls?.target) return
    if ('setViewOffset' in camera && camera.view?.enabled) {
      const wing = bridgeCamera.active === 'port' || bridgeCamera.active === 'starboard'
      const offsetY = size.height * (lifting ? 0 : wing ? 0.13 : 0.24)
      if (camera.view.offsetY !== offsetY) camera.setViewOffset(size.width, size.height, 0, offsetY, size.width, size.height)
    }
    if (lifting) {
      // A broadside shot keeps both ends of the crane path in frame.
      clearChaseBody()
      const target = aft(ship, 82)
      const offset = rotateYaw(portrait ? 65 : 33, -7, ship.yaw)
      camera.position.set(target.x + offset.x, 17, target.z + offset.z)
      controls.target.set(target.x, 7, target.z)
      camera.lookAt(controls.target)
      return
    }
    const kind = diving ? 'triton' : 'eclipse'
    const { pose, world } = diving ? tender : yacht
    const y = diving ? rig.hull.position.y : surface
    const prev = follow.current
    const view = vesselView(kind)
    const look = { x: 0, y: view.look, z: 0 }
    const yaw = phase !== before ? pose.yaw : chaseYaw(prev.yaw, pose.yaw, delta)
    if (phase !== before) {
      const off = chaseOffset(yaw, view.back, view.height)
      camera.position.set(pose.x + off.x, y + off.y, pose.z + off.z)
      controls.target.set(pose.x, y + view.look, pose.z)
    } else {
      const aim = stepChaseCamera(camera.position, prev, pose, y, yaw, look, look)
      controls.target.set(aim.x, aim.y, aim.z)
    }
    const range = camera.position.distanceTo(controls.target)
    const lookOnSphere = diving
      ? range <= view.minDistance + 0.28
      : bridgeCamera.active !== 'outside'
    applyCameraNudge(camera, controls.target, view.minDistance, lookOnSphere)
    const eye = !diving && bridgeCamera.step(camera.position, controls.target, yaw, afloat)
    camera.lookAt(controls.target)
    Object.assign(prev, { x: pose.x, y, z: pose.z, yaw })
    publishChaseBody({
      x: pose.x, y, z: pose.z, yaw: pose.yaw, kind,
      shape: diving ? world.shape : eclipseCameraShape, world,
      anchored: diving ? {
        x: ship.x, z: ship.z, y: surface + (attitude.current?.position.y ?? 0),
        yaw: ship.yaw, shape: eclipseCameraShape,
      } : undefined,
      bridge: eye && attitude.current
        ? { matrix: attitude.current.matrixWorld, orbitYaw: yaw, eye } : undefined,
      cabin: diving && subWreck.phase === 'sail'
        ? { matrix: rig.hull.matrixWorld, orbitYaw: yaw, depth: sub.depth } : undefined })
  })
  return <>
    <group ref={group}>{model}</group>
    <primitive object={rig.group} />
    {away && <><SuspendedParticles /><PickupMarker /></>}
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
  const { group, attitude, lights, model, rideWaves, lines, timer, setVisible, wash, drive } = useModel(map, kind)
  const rig = useSternRig()
  const interpolate = useRemotePose()
  const interpolateSub = useRemotePose()
  const name = useRef('')
  const tag = useMemo(() => kind === 'eclipse' ? makeNameSprite('', 39, 30) : makeNameSprite('', 2, 4), [kind])
  useEffect(() => () => {
    disposeNameSprite(tag)
  }, [tag])

  useFrame((state, delta) => {
    const ship = remoteShip(playerId)
    const fresh = !!ship && shipIsFresh(playerId)
    lights('off')
    setVisible(fresh)
    if (!fresh) {
      rig.update(null, 0, undefined, 0)
      return
    }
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
    drive?.update(delta, ship.port, ship.starboard, ship.rudder, ship.sternAz ?? 0, ship.sternThrust ?? 0, ship.bowThrust ?? 0)
    if (kind === 'eclipse') wash.yacht(pose, time, ship.port, ship.starboard, ship.sternAz ?? 0,
      ship.sternThrust ?? 0, ship.bowThrust ?? 0)
    rideWaves(pose, time, pose.sink, dock, 0, 0, kind === 'triton' ? { ...pose, carrier: ship.carrier } : undefined)
    if (kind === 'eclipse') {
      const t = ship.tender
      const tender = t?.travel === 1 ? { ...t, ...interpolateSub(t, Math.min(delta, 0.1)) } : t
      rig.update(attitude.current, pose.yaw, tender, time)
    }
    lights(!enabled || dock ? 'off' : ship.tender ? 'anchor' : 'power')
  })

  return <>
    <group ref={group}>{model}<primitive object={tag} /></group>
    {kind === 'eclipse' && <primitive object={rig.group} />}
  </>
}
