import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Suspense, use, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { loadMapData, type MapData } from '../map/mapData'
import { useMySlot } from '../net/session'
import { Eclipse } from './boat/Expedition'
import { Motorboat } from './boat/Motorboat'
import { Boat } from './boat/Boat'
import { Ferry } from './boat/Ferry'
import { RemoteFleet } from './boat/RemoteFerry'
import { bindChallengeChart } from './challenge'
import { ChallengeDirector, ChallengeMarkers } from './ChallengeView'
import { helmHardware, WHEEL_RADIUS } from './boat/geometry'
import { chaseOffset, MOTION, spawnPose } from './boat/physics'
import { stepWind } from './boat/wind'
import { useVessel, vesselView } from './boat/vessel'
import { cameraControlGain, helmLookLocal, helmMinDistance, PHONE_HELM } from './cameraDrive'
import { Buoys } from './Buoys'
import { gameMinutes } from './dayClock'
import { environment, updateEnvironment } from './environment'
import { CLEAR_FAR, fogAmount, fogFarPlane, fogSeconds } from './fog'
import { FogWisps } from './FogWisps'
import { dockBoxes, dockPiles } from './harborLayout'
import { NightLights } from './NightLights'
import { Harbors } from './Harbors'
import { MAX_FPS, perf, QUALITY_PRESETS, useQuality } from './quality'
import { createFramePacer, notifyRenderFrame } from './framePacing'
import { TritonConsole } from './boat/TritonConsole'
import { CameraGuard } from './CameraGuard'
import { Sky } from './Sky'
import { Seaweed } from './Seaweed'
import { Terrain } from './Terrain'
import { Trees } from './Trees'
import { Water } from './Water'

/** Samples frame time and renderer stats for the HUD. */
function PerfMonitor() {
  const { gl } = useThree()
  const acc = useMemo(() => ({ frames: 0, time: 0 }), [])
  useFrame((_, delta) => {
    acc.frames++
    acc.time += delta
    if (acc.time >= 0.5) {
      perf.fps = acc.frames / acc.time
      perf.frameMs = (acc.time / acc.frames) * 1000
      perf.drawCalls = gl.info.render.calls
      perf.triangles = gl.info.render.triangles
      acc.frames = 0
      acc.time = 0
    }
  })
  return null
}

/**
 * Draws at most {@link MAX_FPS}. The canvas is `frameloop="never"`, so this loop is the only
 * one that renders — orbit-control invalidations cannot slip extra frames through.
 *
 * r3f reads `clock.getDelta()` before it applies the timestamp passed to `advance`, and that
 * read would fight a manual clock. Elapsed time comes only from the timestamp, in seconds.
 */
function FrameCap() {
  const advance = useThree((s) => s.advance)
  const clock = useThree((s) => s.clock)
  useEffect(() => {
    const pacer = createFramePacer(MAX_FPS)
    const origin = performance.now()
    let raf = 0
    const previousGetDelta = clock.getDelta.bind(clock)
    clock.getDelta = () => 0
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (!pacer.shouldAdvance(now)) return
      advance((now - origin) / 1000)
      notifyRenderFrame(now)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      clock.getDelta = previousGetDelta
    }
  }, [advance, clock])
  return null
}

/** Orbit drag and wheel zoom at the usual chase distance. Close in, {@link ChaseControlGain} lowers both. */
const ORBIT_ROTATE_SPEED = 0.6
const ORBIT_ZOOM_SPEED = 0.8

/**
 * Runs before OrbitControls so this frame's drag uses the current range.
 * CameraGuard restores the aim at -2; the orbit itself updates at -1.
 */
function ChaseControlGain() {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls)
  useFrame(() => {
    const orbit = controls as {
      enabled?: boolean
      target?: THREE.Vector3
      rotateSpeed?: number
      zoomSpeed?: number
    } | null
    if (!orbit?.target || orbit.rotateSpeed == null || orbit.enabled === false) return
    const gain = cameraControlGain(camera.position.distanceTo(orbit.target))
    orbit.rotateSpeed = ORBIT_ROTATE_SPEED * gain
    if (orbit.zoomSpeed != null) orbit.zoomSpeed = ORBIT_ZOOM_SPEED * gain
  }, -1.5)
  return null
}

/** Applies the DPR cap of the active quality preset to the renderer. */
function QualityApplier() {
  const quality = useQuality()
  const setDpr = useThree((s) => s.setDpr)
  useEffect(() => {
    setDpr(Math.min(window.devicePixelRatio || 1, QUALITY_PRESETS[quality].maxDpr))
  }, [quality, setDpr])
  return null
}

function Lighting() {
  const diver = useVessel() === 'triton'
  const sky = useRef<THREE.HemisphereLight>(null)
  const sun = useRef<THREE.DirectionalLight>(null)

  // Update shared shader inputs before the world, then light the final camera.
  useFrame(() => updateEnvironment(gameMinutes(), fogAmount(fogSeconds())), -0.5)
  useFrame(({ scene, gl, camera }) => {
    const { hemiSky, hemiGround, sunColor, sunDirection, fogColor } = environment
    sky.current!.color.copy(hemiSky)
    sky.current!.groundColor.copy(hemiGround)
    sun.current!.color.copy(sunColor)
    sun.current!.position.copy(sunDirection).multiplyScalar(5000)
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(fogColor)
      scene.fog.density = environment.fogDensity
      if (diver && camera.position.y < 0) {
        sky.current!.color.setRGB(0.52, 0.76, 0.84)
        sky.current!.groundColor.setRGB(0.23, 0.31, 0.37)
        scene.fog.color.setHex(0x135369)
        scene.fog.density = 0.034
      }
    }
    const far = fogFarPlane(environment.fogAmount, environment.fogDensity)
    if (camera.far !== far) {
      camera.far = far
      camera.updateProjectionMatrix()
    }
    gl.setClearColor(fogColor)
  })

  return (
    <>
      <hemisphereLight ref={sky} intensity={1} />
      <directionalLight ref={sun} intensity={environment.sunIntensity} />
    </>
  )
}

/** The breeze is the room's, not the hull's. A ferry host still has to advance it. */
function WindClock() {
  useFrame((_, delta) => {
    stepWind(Math.min(Math.max(delta, 0), MOTION.maxFrame))
  })
  return null
}

function usePhoneHelm() {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE_HELM).matches)
  useEffect(() => {
    const media = window.matchMedia(PHONE_HELM)
    const sync = () => setPhone(media.matches)
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])
  return phone
}

function World({ mapPromise }: { mapPromise: Promise<MapData> }) {
  const map = use(mapPromise)
  const docks = useMemo(() => dockBoxes(map), [map])
  const posts = useMemo(() => dockPiles(docks), [docks])
  // Keep the initial berth for the camera and the hull even if the roster changes.
  const assignedSlot = useMySlot()
  const [slot] = useState(assignedSlot)
  const pilot = useVessel()
  // The expedition stays mounted at its original berth through both handoffs.
  const vessel = pilot === 'triton' ? 'eclipse' : pilot
  const PlayerBoat = vessel === 'eclipse' ? Eclipse :
    vessel === 'motor' ? Motorboat : vessel === 'ferry' ? Ferry : Boat
  const view = vesselView(vessel)
  const phone = usePhoneHelm()
  // The phone aim is the wheel, so the deck's 4.5 m floor would stop the lens
  // off the stern. The same floor, measured from the wheel, lands just behind it.
  const minDistance = phone && vessel === 'sail'
    ? helmMinDistance(helmLookLocal(helmHardware().wheel, WHEEL_RADIUS))
    : vesselView(pilot).minDistance

  // Start just astern of the boat, close enough to read the hull. The boat keeps this
  // offset, and the view yaws with the helm about a second behind.
  const spawn = useMemo(() => spawnPose(map, slot, vessel), [map, slot, vessel])
  const target = useMemo(() => new THREE.Vector3(spawn.x, view.look, spawn.z), [spawn, view.look])

  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls)
  // Only choose the starting angle once. A resize must not leave the bridge.
  const [quarter] = useState(vessel === 'eclipse' && !phone ? 0.4 : 0)
  useEffect(() => {
    const off = chaseOffset(spawn.yaw + quarter, view.back, view.height)
    camera.position.set(spawn.x + off.x, off.y, spawn.z + off.z)
    const c = controls as unknown as { target?: THREE.Vector3; update?: () => void } | null
    if (c?.target) {
      c.target.copy(target)
      c.update?.()
    } else {
      camera.lookAt(target)
    }
  }, [camera, controls, spawn, target, view.back, view.height, quarter])

  // Dev-only handle for inspecting the scene from the browser console / automation.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { __sailing?: Record<string, unknown> }
    const sailing = (w.__sailing ??= {})
    sailing.map = map
    sailing.camera = camera
    sailing.controls = controls
    sailing.lookAt = (cx: number, cy: number, cz: number, tx: number, ty: number, tz: number) => {
      camera.position.set(cx, cy, cz)
      const c = controls as unknown as { target?: THREE.Vector3; update?: () => void } | null
      if (c?.target) { c.target.set(tx, ty, tz); c.update?.() } else camera.lookAt(tx, ty, tz)
    }
    return () => { delete w.__sailing }
  }, [map, camera, controls])

  return (
    <>
      <Sky cloudMap={map.textures.detail} />
      <WindClock />
      <Trees map={map} />
      <Buoys map={map} />
      <NightLights posts={posts}>
        <Harbors map={map} docks={docks} posts={posts} />
        <Water map={map}>
          <PlayerBoat map={map} slot={slot} />
          <RemoteFleet map={map} />
        </Water>
      </NightLights>
      <FogWisps detail={map.textures.detail} />
      <ChallengeMarkers />
      <ChallengeDirector />
      <OrbitControls
        makeDefault
        target={target}
        enableDamping
        dampingFactor={0.08}
        rotateSpeed={ORBIT_ROTATE_SPEED}
        zoomSpeed={ORBIT_ZOOM_SPEED}
        minDistance={minDistance}
        maxDistance={9000}
        // keep the camera above the surface
        maxPolarAngle={Math.PI / 2 - 0.015}
        screenSpacePanning={false}
        touches={{ ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }}
      />
      <ChaseControlGain />
      <CameraGuard />
      {/* Read the rendered eye after the guard has snapped it into the cabin. */}
      <Lighting />
      <Terrain map={map} />
      {pilot === 'triton' && <><TritonConsole /><Seaweed /></>}
    </>
  )
}

export function Scene({ onReady }: { onReady?: () => void }) {
  const quality = useQuality()
  const mapPromise = useMemo(() => loadMapData(QUALITY_PRESETS[quality].anisotropy), [quality])

  useEffect(() => {
    let cancelled = false
    mapPromise.then((map) => {
      if (cancelled) return
      bindChallengeChart(map)
      onReady?.()
    })
    return () => { cancelled = true }
  }, [mapPromise, onReady])

  return (
    <Canvas
      frameloop="never"
      // MSAA is expensive on tile-based mobile GPUs; DPR is capped per quality level instead.
      gl={{
        antialias: false,
        powerPreference: 'high-performance',
        alpha: false,
        stencil: false,
        logarithmicDepthBuffer: false,
      }}
      dpr={[1, QUALITY_PRESETS[quality].maxDpr]}
      // 1.5 m keeps depth on the far shore. CameraGuard closes it in when the
      // lens nears a solid, so the hull does not open up before the camera arrives.
      camera={{ fov: 55, near: 1.5, far: CLEAR_FAR }}
      onCreated={({ gl, scene }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping
        gl.toneMappingExposure = 1.0
        gl.setClearColor(environment.fogColor)
        scene.fog = new THREE.FogExp2(environment.fogColor, environment.fogDensity)
      }}
      style={{ touchAction: 'none', zIndex: 0 }}
    >
      <QualityApplier />
      <FrameCap />
      <PerfMonitor />
      <Suspense fallback={null}>
        <World mapPromise={mapPromise} />
      </Suspense>
    </Canvas>
  )
}
