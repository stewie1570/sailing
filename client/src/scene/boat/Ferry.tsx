import { soundFrame } from '../../audio/sound'
import { disposeMesh } from './meshParts'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useRunningLights } from '../navigationLights'
import { createFerryDockingTimer } from './docking'
import { POD_SCREW_OFFSET } from './wash'
import { useHullMotion } from './useHullMotion'
import { noteLocalShip } from '../../net/session'
import { applyNudge, consumeCameraNudge } from '../cameraDrive'
import { clearChaseBody, publishChaseBody } from '../cameraClip'
import { stepFerry } from './ferryDynamics'
import { FERRY_LIGHTS, POD_Y, POD_Z, BRIDGE_EYE, FERRY_CARGO, buildFerry, buildPod, buildPodScrew, buildWheelhouse } from './ferryGeometry'
import { bridgeExitLocal, bridgeLookDir, overFerryDeck, shipToWorld, worldToShip } from './ferryBridge'
import { useChallenge } from '../challenge'
import { Cars } from '../ChallengeView'
import { getPods, stepPods, updatePods } from './pods'
import {
  chaseYaw,
  CHASE_YAW_LAG,
  rotateYaw,
} from './physics'
import { activeClaim, freshWreck } from './ram'
import type { GameStart } from '../spawn'
import { useLocalHull } from './useLocalHull'
import { vesselView } from './vessel'
import { getWind } from './wind'

type OrbitLike = {
  target: THREE.Vector3
  update: () => void
  enabled?: boolean
  sphericalDelta?: { set: (x: number, y: number, z: number) => void }
}

/**
 * The player's vehicle ferry. Two azimuth pods, nothing else. Sails, the
 * wheel and the twin screws are not on this hull, and this frame does not
 * step them. Another sailor is a published pose and a static outline.
 */
export function Ferry({ map, spawn }: GameStart) {
  const cargoOnDeck = useChallenge().cargo === 'deck'
  const { group, attitude, lines, wash, rideWaves, waveRef } = useHullMotion(map, 'ferry')
  const stepDocking = useMemo(() => createFerryDockingTimer(), [])
  const hull = useMemo(() => buildFerry(), [])
  const showLights = useRunningLights(hull, FERRY_LIGHTS)
  const house = useMemo(() => buildWheelhouse(), [])
  const bowPod = useMemo(() => buildPod(), [])
  const sternPod = useMemo(() => buildPod(), [])
  const bowScrew = useMemo(() => buildPodScrew(), [])
  const sternScrew = useMemo(() => buildPodScrew(), [])
  const view = vesselView('ferry')
  const { pose, world, wreckRef, stepHull } = useLocalHull(map, spawn, 'ferry')
  const bowRef = useRef<THREE.Group>(null)
  const sternRef = useRef<THREE.Group>(null)
  const bowSpinRef = useRef<THREE.Group>(null)
  const sternSpinRef = useRef<THREE.Group>(null)
  const follow = useRef({ x: pose.x, y: 0, z: pose.z, yaw: pose.yaw })
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls)
  const gl = useThree((s) => s.gl)
  const bridge = useRef(false)
  const look = useRef({ yaw: 0, pitch: -0.08 })
  const leaveBridge = useRef(false)
  const outsideNear = useRef(1.5)

  useEffect(() => {
    return () => {
      for (const mesh of [hull, house, bowPod, sternPod, bowScrew, sternScrew]) disposeMesh(mesh)
    }
  }, [hull, house, bowPod, sternPod, bowScrew, sternScrew])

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
      get pods() { return getPods() },
      drive(bowAz: number, bowThrust: number, sternAz: number, sternThrust: number) {
        updatePods({ bowAz, bowThrust, sternAz, sternThrust })
      },
      place(x: number, z: number, yaw?: number) {
        const dx = x - pose.x
        const dz = z - pose.z
        pose.x = x
        pose.z = z
        if (yaw != null) pose.yaw = yaw
        pose.speed = 0
        pose.sway = 0
        pose.yawRate = 0
        Object.assign(wreckRef.current, freshWreck())
        camera.position.x += dx
        camera.position.z += dz
        follow.current.x = pose.x
        follow.current.z = pose.z
        follow.current.yaw = pose.yaw
        const orbit = controls as OrbitLike | null
        orbit?.target.set(pose.x, follow.current.y + view.look, pose.z)
      },
    }
    return () => {
      if (w.__sailing) delete w.__sailing.boat
    }
  }, [pose, wreckRef, camera, controls, view.look])

  useEffect(() => {
    const el = gl.domElement
    const pointers = new Map<number, { x: number; y: number }>()
    let drag: number | null = null
    let pinch: number | null = null
    const span = () => {
      const pts = [...pointers.values()]
      if (pts.length < 2) return 0
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
    }
    const onDown = (event: PointerEvent) => {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (!bridge.current) return
      if (event.pointerType === 'mouse' && event.button !== 0) return
      drag = event.pointerId
      el.setPointerCapture(event.pointerId)
    }
    const onMove = (event: PointerEvent) => {
      const prev = pointers.get(event.pointerId)
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (!bridge.current) return
      if (pointers.size >= 2) {
        const next = span()
        // Outside, spreading the fingers dollies in and pinching them dollies out.
        if (pinch != null && pinch > 0 && next < pinch * 0.92) leaveBridge.current = true
        pinch = next
        return
      }
      pinch = null
      if (drag !== event.pointerId || !prev) return
      // Drag left looks left, drag down looks down.
      look.current.yaw -= (event.clientX - prev.x) * 0.0032
      look.current.pitch = Math.min(1.15, Math.max(-1.2, look.current.pitch - (event.clientY - prev.y) * 0.0032))
    }
    const onUp = (event: PointerEvent) => {
      pointers.delete(event.pointerId)
      if (drag === event.pointerId) drag = null
      pinch = pointers.size >= 2 ? span() : null
    }
    const onWheel = (event: WheelEvent) => {
      if (!bridge.current) return
      event.preventDefault()
      if (event.deltaY > 0) leaveBridge.current = true
    }
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
      el.removeEventListener('wheel', onWheel)
      bridge.current = false
      const orbit = controls as OrbitLike | null
      if (orbit) orbit.enabled = true
      const cam = camera as THREE.PerspectiveCamera
      if (cam.isPerspectiveCamera && cam.near < 0.4) {
        cam.near = outsideNear.current
        cam.updateProjectionMatrix()
      }
    }
  }, [camera, controls, gl])

  useEffect(() => () => clearChaseBody(), [])

  useFrame((state, delta) => {
    const time = state.clock.elapsedTime
    const wreck = wreckRef.current
    const air = { wind: getWind(), time }
    const status = stepDocking(time, wreck.phase === 'sail' ? lines.docks : [], pose, getPods())
    const docking = stepHull(time, delta, follow.current, status, (body, step) => {
      stepPods(step)
      stepFerry(body, getPods(), step, air, status?.state === 'moored')
    })
    const command = getPods()
    const bowAim = command.bowAim ?? command.bowAz
    const sternAim = command.sternAim ?? command.sternAz
    noteLocalShip({
      kind: 'ferry',
      x: pose.x,
      z: pose.z,
      yaw: pose.yaw,
      rudder: 0,
      port: 0,
      starboard: 0,
      hoist: 0,
      boom: 0,
      jibHoist: 0,
      clew: 0,
      vane: 0,
      luff: 0,
      jibLuff: 0,
      spinHoist: 0,
      spinLuff: 0,
      speed: pose.speed,
      sway: pose.sway,
      sink: wreck.depth,
      ram: activeClaim(wreck, performance.now()),
      bowAz: bowAim,
      sternAz: sternAim,
      bowThrust: command.bowThrust,
      sternThrust: command.sternThrust,
    })

    const spin = Math.min(Math.max(delta, 0), 0.1)
    // The screw faces opposite the push, so ahead thrust drives the hull forward.
    if (bowRef.current) bowRef.current.rotation.y = bowAim + Math.PI
    if (sternRef.current) sternRef.current.rotation.y = sternAim + Math.PI
    if (bowSpinRef.current) bowSpinRef.current.rotation.z += command.bowThrust * 14 * spin
    if (sternSpinRef.current) sternSpinRef.current.rotation.z += command.sternThrust * 14 * spin

    showLights(docking?.state === 'moored' || wreck.phase !== 'sail' ? 'off' : 'power')
    const dock = docking?.state === 'moored' ? docking.dock : null
    wash.pods(pose, time, bowAim, command.bowThrust, sternAim, command.sternThrust)
    const y = rideWaves(pose, time, wreck.depth, dock)
    soundFrame({
      kind: 'ferry', time, pose, wave: waveRef.current, wreck: wreck.phase !== 'sail',
      first: command.bowThrust, second: command.sternThrust,
    })
    const orbit = controls as OrbitLike | null
    if (orbit?.target) {
      const nudged = consumeCameraNudge()
      const cam = camera as THREE.PerspectiveCamera
      const prev = follow.current
      if (bridge.current) {
        look.current.yaw -= nudged.yaw
        look.current.pitch = Math.min(1.15, Math.max(-1.2, look.current.pitch + nudged.height * 0.06))
        const zoomOut = leaveBridge.current || nudged.distance > 1.001
        leaveBridge.current = false
        if (zoomOut) {
          bridge.current = false
          orbit.enabled = true
          orbit.sphericalDelta?.set(0, 0, 0)
          if (cam.isPerspectiveCamera) {
            cam.near = outsideNear.current
            cam.updateProjectionMatrix()
          }
          const spot = shipToWorld(pose, y, bridgeExitLocal(look.current.yaw))
          camera.position.set(spot.x, spot.y, spot.z)
          orbit.target.set(pose.x, y + view.look, pose.z)
          camera.lookAt(orbit.target)
          prev.yaw = pose.yaw
        } else {
          orbit.enabled = false
          // The chase lens may already have closed in on a solid. Anything
          // still wider than the chair's plane is the outside value to restore.
          if (cam.isPerspectiveCamera && cam.near > 0.2) {
            outsideNear.current = cam.near
            cam.near = 0.15
            cam.updateProjectionMatrix()
          }
          const eye = shipToWorld(pose, y, BRIDGE_EYE)
          const dir = bridgeLookDir(pose.yaw, look.current.yaw, look.current.pitch)
          camera.position.set(eye.x, eye.y, eye.z)
          orbit.target.set(eye.x + dir.x * 3, eye.y + dir.y * 3, eye.z + dir.z * 3)
          camera.lookAt(orbit.target)
        }
      } else {
        const lagged = chaseYaw(prev.yaw, pose.yaw, delta, CHASE_YAW_LAG)
        const dYaw = lagged - prev.yaw
        prev.yaw = lagged
        camera.position.x += pose.x - prev.x
        camera.position.y += y - prev.y
        camera.position.z += pose.z - prev.z
        if (dYaw !== 0) {
          const off = rotateYaw(camera.position.x - pose.x, camera.position.z - pose.z, dYaw)
          camera.position.x = pose.x + off.x
          camera.position.z = pose.z + off.z
        }
        orbit.target.set(pose.x, y + view.look, pose.z)
        applyNudge(camera, orbit.target, nudged)
        camera.lookAt(orbit.target)
        const local = worldToShip(pose, y, camera.position.x, camera.position.y, camera.position.z)
        if (overFerryDeck(local.x, local.y, local.z)) {
          bridge.current = true
          look.current.yaw = 0
          look.current.pitch = 0
          orbit.enabled = false
          if (cam.isPerspectiveCamera && cam.near > 0.2) {
            outsideNear.current = cam.near
            cam.near = 0.15
            cam.updateProjectionMatrix()
          }
          const eye = shipToWorld(pose, y, BRIDGE_EYE)
          const dir = bridgeLookDir(pose.yaw, look.current.yaw, look.current.pitch)
          camera.position.set(eye.x, eye.y, eye.z)
          orbit.target.set(eye.x + dir.x * 3, eye.y + dir.y * 3, eye.z + dir.z * 3)
          camera.lookAt(orbit.target)
        }
      }
      prev.x = pose.x
      prev.y = y
      prev.z = pose.z
    }
    publishChaseBody({ x: pose.x, z: pose.z, yaw: pose.yaw, y, kind: 'ferry', shape: world.shape, world })
    // The cabin is only the outside shell. From the chair it is left off,
    // so the view is the deck and the lake.
    house.visible = !bridge.current
  })

  return (
    <group ref={group} position={[pose.x, 0, pose.z]} rotation={[0, pose.yaw, 0]}>
      <primitive object={lines.mesh} />
      <group ref={attitude}>
        <primitive object={hull} />
        <primitive object={house} />
        {cargoOnDeck && (
          <group position={[FERRY_CARGO.x, FERRY_CARGO.y, FERRY_CARGO.z]}>
            <Cars file />
          </group>
        )}
        <group ref={bowRef} position={[0, POD_Y, POD_Z]}>
          <primitive object={bowPod} />
          <group ref={bowSpinRef} position={[0, 0, POD_SCREW_OFFSET]}>
            <primitive object={bowScrew} />
          </group>
        </group>
        <group ref={sternRef} position={[0, POD_Y, -POD_Z]}>
          <primitive object={sternPod} />
          <group ref={sternSpinRef} position={[0, 0, POD_SCREW_OFFSET]}>
            <primitive object={sternScrew} />
          </group>
        </group>
      </group>
    </group>
  )
}
