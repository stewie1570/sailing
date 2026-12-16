import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { MapData } from '../../map/mapData'
import { noteLocalShip, remoteShip, shipIsFresh } from '../../net/session'
import { clearChaseBody, publishChaseBody } from '../cameraClip'
import { applyCameraNudge, DECK_LOOK, stepChaseCamera } from '../cameraDrive'
import { useChallenge } from '../challenge'
import { Crate } from '../ChallengeView'
import { useRunningLights } from '../navigationLights'
import { createMotorDockingTimer } from './docking'
import { RUDDER_LOCK, WHEEL_LOCK } from './dynamics'
import { buildPropeller, buildWheel, WHEEL_RADIUS } from './geometry'
import { getHelm, updateHelm } from './helm'
import { useHullMotion } from './useHullMotion'
import { createOutboard, MOTOR_Z, stepMotor } from './motorDynamics'
import { buildMotorboat, buildOutboard, MOTOR_CARGO, MOTOR_LIGHTS, MOTOR_WHEEL } from './motorGeometry'
import { chaseYaw } from './physics'
import { activeClaim, freshWreck } from './ram'
import { makeNameSprite, retitle } from './RemoteBoat'
import { publishWheel, publishWheelWorld } from './telemetry'
import { useLocalHull } from './useLocalHull'
import { useRemotePose } from './useRemotePose'
import { createEngineWash, createHullWake, disposeEngineWash, disposeHullWake, poseEngineWash, poseHullWake } from './wash'
import { MOTOR_LOA, vesselView } from './vessel'
import { getWind } from './wind'

const PROP_Z = -0.34
const WHEEL_SCALE = 0.61

/** Same moving parts and wake whether driven here or by a room snapshot. */
function useMotorModel(map: MapData) {
  const motion = useHullMotion(map, 'motor')
  const stepDocking = useMemo(() => createMotorDockingTimer(), [])
  const hull = useMemo(() => buildMotorboat(), [])
  const lights = useRunningLights(hull, MOTOR_LIGHTS)
  const engine = useMemo(() => buildOutboard(), [])
  const prop = useMemo(() => buildPropeller(), [])
  // The rotating hub covers the end of the 45 mm radius steering shaft.
  const wheel = useMemo(() => buildWheel(0.05 / WHEEL_SCALE), [])
  const wash = useMemo(() => createEngineWash(0, PROP_Z), [])
  const wake = useMemo(() => createHullWake(-MOTOR_LOA / 2, 1), [])
  const leg = useRef<THREE.Group>(null)
  const jet = useRef<THREE.Group>(null)

  useEffect(() => () => {
    for (const mesh of [hull, engine, prop, wheel]) {
      mesh.geometry.dispose()
      if (Array.isArray(mesh.material)) mesh.material.forEach(m => m.dispose())
      else mesh.material.dispose()
    }
    disposeEngineWash(wash)
    disposeHullWake(wake)
  }, [hull, engine, prop, wheel, wash, wake])

  function animate(time: number, dt: number, throttle: number, steering: number, speed: number) {
    wheel.rotation.set(0, 0, steering * WHEEL_LOCK)
    if (leg.current) leg.current.rotation.y = steering * RUDDER_LOCK
    if (jet.current) jet.current.rotation.y = steering * RUDDER_LOCK
    prop.rotateZ(throttle * 24 * dt)
    poseEngineWash(wash, throttle, 0, time)
    poseHullWake(wake, speed, steering, time)
  }

  const model = (
    <>
      <primitive object={hull} />
      <primitive object={wheel} position={MOTOR_WHEEL} scale={WHEEL_SCALE} />
      <group ref={leg} position={[0, 0, MOTOR_Z]}>
        <primitive object={engine} />
        <primitive object={prop} position={[0, -0.43, PROP_Z]} />
      </group>
    </>
  )
  const foam = (
    <>
      <group ref={jet} position={[0, 0, MOTOR_Z]}>
        <primitive object={wash.mesh} />
      </group>
      <primitive object={wake.mesh} />
    </>
  )
  return { animate, model, foam, lights, stepDocking, motion }
}

export function Motorboat({ map, slot = 0 }: { map: MapData; slot?: number }) {
  const { pose, world, wreckRef, stepHull } = useLocalHull(map, slot, 'motor')
  const { animate, model, foam, lights, stepDocking, motion } = useMotorModel(map)
  const { group, attitude, lines, rideWaves } = motion
  const motor = useRef(createOutboard())
  const cargo = useChallenge().cargo === 'deck'
  const follow = useRef({ x: pose.x, y: 0, z: pose.z, yaw: pose.yaw })
  const camera = useThree(s => s.camera)
  const controls = useThree(s => s.controls) as { target: THREE.Vector3 } | null
  const hub = useMemo(() => new THREE.Vector3(), [])
  const rim = useMemo(() => new THREE.Vector3(), [])

  useEffect(() => () => {
    clearChaseBody()
    publishWheelWorld(null)
    publishWheel(0, 0, 0, false)
  }, [])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { __sailing?: Record<string, unknown> }
    const sailing = (w.__sailing ??= {})
    sailing.boat = {
      get x() { return pose.x },
      get z() { return pose.z },
      get yaw() { return pose.yaw },
      get speed() { return pose.speed },
      get sway() { return pose.sway },
      get yawRate() { return pose.yawRate },
      get throttle() { return getHelm().starboard },
      get rudder() { return getHelm().rudder },
      drive(throttle: number, steering: number) { updateHelm({ starboard: throttle, rudder: steering }) },
      place(x: number, z: number, yaw = pose.yaw) {
        camera.position.x += x - pose.x
        camera.position.z += z - pose.z
        controls?.target.set(x, follow.current.y + DECK_LOOK.y, z)
        Object.assign(follow.current, { x, z, yaw })
        Object.assign(wreckRef.current, freshWreck())
        Object.assign(motor.current, createOutboard())
        Object.assign(pose, { x, z, yaw, speed: 0, sway: 0, yawRate: 0 })
      },
    }
    return () => { delete sailing.boat }
  }, [pose, wreckRef, camera, controls])

  useFrame((state, delta) => {
    const time = state.clock.elapsedTime
    const { starboard: throttle, rudder } = getHelm()
    const wreck = wreckRef.current
    const drive = motor.current
    if (wreck.phase !== 'sail') drive.rpm = 0
    const air = { time, wind: getWind() }
    const status = stepDocking(time, wreck.phase === 'sail' ? lines.docks : [], pose, throttle)
    const docking = stepHull(time, delta, follow.current, status, (body, step) => {
      stepMotor(body, drive, throttle, rudder, step, air, status?.state === 'moored')
    })
    noteLocalShip({
      kind: 'motor', x: pose.x, z: pose.z, yaw: pose.yaw, speed: pose.speed, sway: pose.sway,
      rudder: drive.steering, port: 0, starboard: drive.rpm, sink: wreck.depth, ram: activeClaim(wreck, performance.now()),
      hoist: 0, boom: 0, jibHoist: 0, clew: 0, vane: 0, luff: 0, jibLuff: 0, spinHoist: 0, spinLuff: 0,
    })
    const dock = docking?.state === 'moored' ? docking.dock : null
    const y = rideWaves(pose, time, wreck.depth, dock)
    lights(dock || wreck.phase !== 'sail' ? 'off' : 'power')
    animate(time, Math.min(delta, 0.1), drive.rpm, drive.steering, pose.speed)
    const deck = attitude.current
    if (!deck) return
    hub.copy(MOTOR_WHEEL).applyMatrix4(deck.matrixWorld)
    rim.copy(MOTOR_WHEEL)
    rim.setX(rim.x + WHEEL_RADIUS * WHEEL_SCALE)
    publishWheelWorld(hub, rim.applyMatrix4(deck.matrixWorld))

    if (controls?.target) {
      const prev = follow.current
      const yaw = chaseYaw(prev.yaw, pose.yaw, delta)
      const aim = stepChaseCamera(camera.position, prev, pose, y, yaw, DECK_LOOK, DECK_LOOK)
      controls.target.set(aim.x, aim.y, aim.z)
      applyCameraNudge(camera, controls.target, vesselView('motor').minDistance)
      camera.lookAt(controls.target)
      Object.assign(prev, { x: pose.x, y, z: pose.z, yaw })
    }
    publishChaseBody({ x: pose.x, y, z: pose.z, yaw: pose.yaw, kind: 'motor', shape: world.shape, world })
  })

  return (
    <group ref={group}>
      <group ref={attitude}>
        {model}
        {cargo && <group position={[MOTOR_CARGO.x, MOTOR_CARGO.y + 0.04, MOTOR_CARGO.z]}><Crate /></group>}
      </group>
      {foam}
      <primitive object={lines.mesh} />
    </group>
  )
}

export function RemoteMotorboat({ map, playerId }: { map: MapData; playerId: string }) {
  const { animate, model, foam, lights, stepDocking, motion } = useMotorModel(map)
  const { group, attitude, lines, rideWaves, setVisible } = motion
  const interpolate = useRemotePose()
  const name = useRef('Sailor')
  const tag = useMemo(() => makeNameSprite('Sailor', 4.3, 5), [])
  useEffect(() => () => {
    tag.material.map?.dispose()
    tag.material.dispose()
  }, [tag])

  useFrame((state, delta) => {
    const ship = remoteShip(playerId)
    lights('off')
    const fresh = !!ship && shipIsFresh(playerId)
    setVisible(fresh)
    if (!fresh) return
    if (ship.name !== name.current) {
      name.current = ship.name
      retitle(tag, ship.name)
    }
    const time = state.clock.elapsedTime
    const dt = Math.min(delta, 0.1)
    const pose = interpolate(ship, dt)
    const docking = stepDocking(time, ship.sink ? [] : lines.docks, { ...ship, yawRate: 0 }, ship.starboard)
    const dock = docking?.state === 'moored' && !ship.speed && !ship.sway ? docking.dock : null
    rideWaves(pose, time, pose.sink, dock)
    lights(dock || ship.sink ? 'off' : 'power')
    animate(time, dt, ship.starboard, ship.rudder, ship.speed)
  })

  return (
    <group ref={group}>
      <group ref={attitude}>{model}</group>
      {foam}
      <primitive object={lines.mesh} />
      <primitive object={tag} />
    </group>
  )
}
