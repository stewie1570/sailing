import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useRunningLights } from '../navigationLights'
import type { MapData } from '../../map/mapData'
import { applyCameraNudge, chaseAim, DECK_LOOK, helmLookLocal, PHONE_HELM, stepChaseCamera, type ChaseLook } from '../cameraDrive'
import { clearChaseBody, publishChaseBody } from '../cameraClip'
import { inHarbor } from '../harborLayout'
import {
  SLOOP_LIGHTS,
  buildBoom,
  buildFenders,
  buildJib,
  buildMainsail,
  buildSpin,
  buildPropeller,
  buildPropStrut,
  buildRudder,
  buildSailboat,
  buildVane,
  buildWheel,
  helmHardware,
  jibFrame,
  poseJib,
  poseSpin,
  rigFrame,
  spinFrame,
  WHEEL_RADIUS,
  CARGO_DECK,
} from './geometry'
import { useChallenge } from '../challenge'
import { Crate } from '../ChallengeView'
import { getHelm, updateHelm } from './helm'
import {
  chaseYaw,
  CHASE_YAW_LAG,
  MOTION,
  swell,
} from './physics'
import { createDockingTimer } from './docking'
import { useMooringLines } from './mooringLines'
import { stepMotion, WHEEL_LOCK, RUDDER_LOCK } from './dynamics'
import { heelTarget, stepHeel } from './heel'
import { getBoom, getClew, getHoist, getJibHoist, getSpinHalf, getSpinHoist, luffAmount, readRig, stepHoist, stepJibHoist, stepSpinHoist } from './sail'
import { getWind, getWindDebug } from './wind'
import { noteLocalShip } from '../../net/session'
import { activeClaim, freshWreck, sinkPitch } from './ram'
import { useLocalHull } from './useLocalHull'
import { enginesRunning, publishWheel, publishWheelWorld } from './telemetry'
import { createEngineWash, createHullWake, disposeEngineWash, disposeHullWake, poseEngineWash, poseHullWake } from './wash'

type OrbitLike = { target: THREE.Vector3; update: () => void }

function chaseLookFor(phone: boolean, wheel: { x: number; y: number; z: number }): ChaseLook {
  return phone ? helmLookLocal(wheel, WHEEL_RADIUS) : DECK_LOOK
}

function disposeMesh(mesh: THREE.Mesh) {
  mesh.geometry.dispose()
  const material = mesh.material
  if (Array.isArray(material)) material.forEach((m) => m.dispose())
  else material.dispose()
}

/**
 * The player's sloop. Twin screws and a rudder, a wash ribbon off each screw, a stern wake once she has way on, a main on the boom, a jib
 * on the forestay, and an asymmetric spinnaker. The wheel and the blade turn with the helm. Each sail swings
 * only as far as its sheet allows, and the wind pushes it out. The hull stops when it
 * meets the shore, a dock, or any other solid mesh. Fenders hung in a harbor are
 * only drawn, so the dock still meets the topsides and the fenders look squeezed.
 * Another sailor is solid too.
 * The boat going forward into that hull wins, and the one it drove into sinks
 * to the lakebed, then comes back at the berth it started on. The camera rides along
 * and chases the heading about a second behind, finishing at the same angle
 * relative to the hull.
 * A drawing sail lays the hull over to leeward. The lean is strongest on a
 * close reach, still strong on a beam reach, and gone on a run. It is a roll
 * of the mesh about the bow axis, so the chase view stays level and the
 * waterline the collision uses does not move. The wash stays on the lake.
 */
export function Boat({ map, slot = 0 }: { map: MapData; slot?: number }) {
  const cargoOnDeck = useChallenge().cargo === 'deck'
  const hull = useMemo(() => buildSailboat(), [])
  const showLights = useRunningLights(hull, SLOOP_LIGHTS)
  const lines = useMooringLines(map)
  const stepDocking = useMemo(() => createDockingTimer(), [])
  const fenders = useMemo(() => buildFenders(), [])
  const [fendersHung, setFendersHung] = useState(false)
  const wheel = useMemo(() => buildWheel(), [])
  const boomMesh = useMemo(() => buildBoom(), [])
  const sailMesh = useMemo(() => buildMainsail(), [])
  const jibMesh = useMemo(() => buildJib(), [])
  const spinMesh = useMemo(() => buildSpin(), [])
  const vaneMesh = useMemo(() => buildVane(), [])
  const rig = useMemo(() => rigFrame(), [])
  const jibRig = useMemo(() => jibFrame(), [])
  const spinRig = useMemo(() => spinFrame(), [])
  const rudderMesh = useMemo(() => buildRudder(), [])
  const portProp = useMemo(() => buildPropeller(), [])
  const stbdProp = useMemo(() => buildPropeller(), [])
  const portStrut = useMemo(() => buildPropStrut(), [])
  const stbdStrut = useMemo(() => buildPropStrut(), [])
  const portWash = useMemo(() => createEngineWash(1), [])
  const stbdWash = useMemo(() => createEngineWash(-1), [])
  const hullWake = useMemo(() => createHullWake(), [])
  const hardware = useMemo(() => helmHardware(), [])
  const { pose, world, wreckRef, stepHull } = useLocalHull(map, slot, 'sail')
  const group = useRef<THREE.Group>(null)
  const attitude = useRef<THREE.Group>(null)
  const heel = useRef(0)
  const wheelRef = useRef<THREE.Group>(null)
  const boomRef = useRef<THREE.Group>(null)
  const sailRef = useRef<THREE.Group>(null)
  const jibRef = useRef<THREE.Group>(null)
  const spinSailRef = useRef<THREE.Group>(null)
  const vaneRef = useRef<THREE.Group>(null)
  const camberSide = useRef(1)
  const rudderRef = useRef<THREE.Group>(null)
  const portSpinRef = useRef<THREE.Group>(null)
  const stbdSpinRef = useRef<THREE.Group>(null)
  const follow = useRef({ x: pose.x, y: 0, z: pose.z, yaw: pose.yaw })
  // The scene starts aimed at the deck centre. The first phone frame moves the aim up over the wheel.
  const chaseLook = useRef<ChaseLook>(DECK_LOOK)
  const phoneRef = useRef(typeof window !== 'undefined' ? window.matchMedia(PHONE_HELM).matches : false)
  const scratch = useMemo(() => ({ hub: new THREE.Vector3(), rim: new THREE.Vector3() }), [])
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls)

  useEffect(() => {
    const media = window.matchMedia(PHONE_HELM)
    const sync = () => { phoneRef.current = media.matches }
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    return () => {
      for (const mesh of [hull, fenders, wheel, boomMesh, sailMesh, jibMesh, spinMesh, vaneMesh, rudderMesh, portProp, stbdProp, portStrut, stbdStrut]) disposeMesh(mesh)
      disposeEngineWash(portWash)
      disposeEngineWash(stbdWash)
      disposeHullWake(hullWake)
    }
  }, [hull, fenders, wheel, boomMesh, sailMesh, jibMesh, spinMesh, vaneMesh, rudderMesh, portProp, stbdProp, portStrut, stbdStrut, portWash, stbdWash, hullWake])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { __sailing?: Record<string, unknown> }
    const sailing = (w.__sailing ??= {})
    const api = {
      get x() { return pose.x },
      get z() { return pose.z },
      get yaw() { return pose.yaw },
      get speed() { return pose.speed },
      get sway() { return pose.sway },
      get yawRate() { return pose.yawRate },
      get heel() { return heel.current },
      get port() { return getHelm().port },
      get starboard() { return getHelm().starboard },
      get rudder() { return getHelm().rudder },
      get halyard() { return getHelm().halyard },
      get sheet() { return getHelm().sheet },
      get hoist() { return getHoist() },
      get boom() { return getBoom() },
      get jib() { return getHelm().jib },
      get spin() { return getHelm().spin },
      get jibPort() { return getHelm().jibPort },
      get jibStarboard() { return getHelm().jibStarboard },
      get jibHoist() { return getJibHoist() },
      get spinHoist() { return getSpinHoist() },
      get clew() { return getClew() },
      drive(port: number, starboard: number, rudder: number) {
        updateHelm({ port, starboard, rudder })
      },
      sail(halyard: number, sheet: number) {
        updateHelm({ halyard, sheet })
      },
      setJib(jib: number, jibPort: number, jibStarboard: number) {
        updateHelm({ jib, jibPort, jibStarboard })
      },
      setSpin(spin: number) {
        updateHelm({ spin })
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
        const look = chaseLookFor(window.matchMedia(PHONE_HELM).matches, helmHardware().wheel)
        chaseLook.current = look
        const orbit = controls as OrbitLike | null
        const aim = chaseAim(pose, follow.current.y, pose.yaw, look)
        orbit?.target.set(aim.x, aim.y, aim.z)
      },
    }
    sailing.boat = api
    sailing.wind = {
      get blowYaw() { return getWind().blowYaw },
      get speed() { return getWind().speed },
      get shifting() { return getWind().shifting },
      get age() { return getWindDebug().age },
      get phase() { return getWindDebug().phase },
    }
    return () => {
      if (!w.__sailing) return
      delete w.__sailing.boat
      delete w.__sailing.wind
    }
  }, [pose, wreckRef, camera, controls])

  useFrame((state, delta) => {
    const drive = getHelm()
    const time = state.clock.elapsedTime
    const frame = Math.min(Math.max(delta, 0), MOTION.maxFrame)
    stepHoist(drive.halyard, frame)
    stepJibHoist(drive.jib, frame)
    stepSpinHoist(drive.spin, frame)
    const wind = getWind()
    const sail = {
      hoist: getHoist(),
      sheet: drive.sheet,
      jibHoist: getJibHoist(),
      jibPort: drive.jibPort,
      jibStarboard: drive.jibStarboard,
      spinHoist: getSpinHoist(),
    }
    const wreck = wreckRef.current
    const status = stepDocking(time, wreck.phase === 'sail' ? lines.docks : [], pose, drive, sail)
    const docking = stepHull(time, delta, follow.current, status, (body, step) => {
      stepMotion(body, drive, step, { time, wind, sail }, status?.state === 'moored')
    })

    const spin = Math.min(Math.max(delta, 0), 0.1)
    if (wheelRef.current) wheelRef.current.rotation.z = drive.rudder * WHEEL_LOCK
    if (rudderRef.current) rudderRef.current.rotation.y = drive.rudder * RUDDER_LOCK
    const boomAngle = getBoom()
    const trim = readRig(pose, wind)
    const hoistNow = getHoist()
    const flap = luffAmount(trim.main.aoa, trim.main.awa, hoistNow)
    noteLocalShip({
      kind: 'sail',
      x: pose.x,
      z: pose.z,
      yaw: pose.yaw,
      rudder: drive.rudder,
      port: drive.port,
      starboard: drive.starboard,
      hoist: hoistNow,
      boom: boomAngle,
      jibHoist: getJibHoist(),
      clew: getClew(),
      vane: trim.main.awa,
      luff: flap,
      jibLuff: trim.jib.luff,
      spinHoist: getSpinHoist(),
      spinLuff: trim.spin.luff,
      speed: pose.speed,
      sway: pose.sway,
      sink: wreck.depth,
      ram: activeClaim(wreck, performance.now()),
    })
    if (boomRef.current) boomRef.current.rotation.y = boomAngle
    if (sailRef.current) {
      const h = hoistNow
      if (Math.abs(boomAngle) > 0.08) camberSide.current = boomAngle > 0 ? -1 : 1
      const gust = Math.min(1, trim.main.aws / 3.5)
      const amp = flap * (0.4 + 0.6 * gust)
      // Two rates, so a luffing main slats instead of wagging on a clock.
      const wag = Math.sin(time * (7.2 + 5 * gust)) * 0.62 + Math.sin(time * (15.5 + 4 * gust) + 0.8) * 0.38
      sailRef.current.rotation.y = amp * wag * 0.22
      sailRef.current.rotation.x = amp * Math.sin(time * (11.4 + 3 * gust) + 0.3) * 0.07
      const belly = 1 - amp * 0.72
      sailRef.current.scale.set(camberSide.current * belly, Math.max(h, 0.001), 1)
      sailRef.current.visible = h > 0.02
    }
    if (jibRef.current) {
      poseJib(jibMesh, jibRig, getClew(), getJibHoist(), trim.jib.luff, time)
      jibRef.current.visible = getJibHoist() > 0.02
    }
    if (spinSailRef.current) {
      poseSpin(spinMesh, spinRig, getClew(), getSpinHalf(), getSpinHoist(), trim.spin.luff, time)
      spinSailRef.current.visible = getSpinHoist() > 0.02
    }
    if (vaneRef.current) vaneRef.current.rotation.y = trim.main.awa
    if (portSpinRef.current) portSpinRef.current.rotation.z += drive.port * 16 * spin
    if (stbdSpinRef.current) stbdSpinRef.current.rotation.z -= drive.starboard * 16 * spin
    poseEngineWash(portWash, drive.port, drive.rudder, time)
    poseEngineWash(stbdWash, drive.starboard, drive.rudder, time)
    poseHullWake(hullWake, pose.speed, drive.rudder, time)

    const y = swell(pose.x, pose.z, time) - wreck.depth
    const g = group.current
    // Sinking takes the keel's righting moment with it, so the lean eases out.
    const afloat = wreck.depth > 0 ? Math.max(0, 1 - wreck.depth / 3) : 1
    const target = afloat * heelTarget(
      trim.main.awa,
      trim.main.aws,
      hoistNow * (1 - flap),
      getJibHoist() * (1 - trim.jib.luff),
      getSpinHoist() * (1 - trim.spin.luff),
    )
    heel.current = stepHeel(heel.current, target, frame)
    showLights(docking?.state === 'moored' || wreck.phase !== 'sail' ? 'off' : enginesRunning(drive.port, drive.starboard) ? 'power' : 'sail')
    lines.update(docking?.state === 'moored' ? docking.dock : null, pose, y, heel.current)
    if (g) {
      g.position.set(pose.x, y, pose.z)
      g.rotation.x = sinkPitch(wreck.depth)
      g.rotation.y = pose.yaw
      const lean = attitude.current
      if (lean) {
        // Positive roll puts the starboard rail down.
        lean.rotation.z = heel.current
        lean.updateWorldMatrix(true, false)
      } else {
        g.updateWorldMatrix(true, false)
      }
    }
    // Hung only inside a basin. The mesh is not part of the collider, so this is only a draw flag.
    const hung = inHarbor(map, pose.x, pose.z)
    if (hung !== fendersHung) setFendersHung(hung)

    const orbit = controls as OrbitLike | null
    if (orbit?.target) {
      const prev = follow.current
      // Trail the heading by about a second, then sit at the same angle relative to the boat.
      // On a phone the centre of that picture stays just above the wheel.
      const lagged = chaseYaw(prev.yaw, pose.yaw, delta, CHASE_YAW_LAG)
      const look = chaseLookFor(phoneRef.current, hardware.wheel)
      const aim = stepChaseCamera(camera.position, prev, pose, y, lagged, chaseLook.current, look)
      chaseLook.current = look
      prev.yaw = lagged
      orbit.target.set(aim.x, aim.y, aim.z)
      applyCameraNudge(camera, orbit.target)
      camera.lookAt(orbit.target)
      prev.x = pose.x
      prev.y = y
      prev.z = pose.z
    }

    publishChaseBody({ x: pose.x, z: pose.z, yaw: pose.yaw, y, kind: 'sail', shape: world.shape, world })
    if (!g) {
      publishWheelWorld(null)
      return
    }
    // The guard projects this after it has moved the lens, so the slider
    // sits on the picture rather than on an aim that may be inside the hull.
    const basis = attitude.current ?? g
    scratch.hub.set(hardware.wheel.x, hardware.wheel.y, hardware.wheel.z).applyMatrix4(basis.matrixWorld)
    scratch.rim.set(hardware.wheel.x + WHEEL_RADIUS, hardware.wheel.y, hardware.wheel.z).applyMatrix4(basis.matrixWorld)
    publishWheelWorld(scratch.hub, scratch.rim)
  })

  useEffect(() => () => {
    clearChaseBody()
    publishWheelWorld(null)
    publishWheel(0, 0, 0, false)
  }, [])

  const wheelPos = hardware.wheel
  const rudderPos = hardware.rudder
  const portPos = hardware.portScrew
  const stbdPos = hardware.starboardScrew

  return (
    <group ref={group} position={[pose.x, 0, pose.z]} rotation={[0, pose.yaw, 0]}>
      <group ref={attitude}>
        <primitive object={hull} />
        {cargoOnDeck && (
          <group position={[CARGO_DECK.x, CARGO_DECK.y + 0.04, CARGO_DECK.z]}>
            <Crate />
          </group>
        )}
        <primitive object={fenders} visible={fendersHung} />
        <group ref={boomRef} position={[rig.boomX, rig.boomY, rig.boomZ]}>
          <primitive object={boomMesh} />
          <group ref={sailRef} visible={false}>
            <primitive object={sailMesh} />
          </group>
        </group>
        <group ref={jibRef} visible={false}>
          <primitive object={jibMesh} />
        </group>
        <group ref={spinSailRef} visible={false}>
          <primitive object={spinMesh} />
        </group>
        <group ref={vaneRef} position={[0, rig.vaneY, rig.vaneZ]}>
          <primitive object={vaneMesh} />
        </group>
        <group ref={wheelRef} position={[wheelPos.x, wheelPos.y, wheelPos.z]}>
          <primitive object={wheel} />
        </group>
        <group ref={rudderRef} position={[rudderPos.x, rudderPos.y, rudderPos.z]}>
          <primitive object={rudderMesh} />
        </group>
        <group position={[portPos.x, portPos.y, portPos.z]}>
          <primitive object={portStrut} />
          <group ref={portSpinRef}>
            <primitive object={portProp} />
          </group>
        </group>
        <group position={[stbdPos.x, stbdPos.y, stbdPos.z]}>
          <primitive object={stbdStrut} />
          <group ref={stbdSpinRef}>
            <primitive object={stbdProp} />
          </group>
        </group>
      </group>
      <primitive object={lines.mesh} />
      <primitive object={portWash.mesh} />
      <primitive object={stbdWash.mesh} />
      <primitive object={hullWake.mesh} />
    </group>
  )
}
