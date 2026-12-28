import { useFrame, useLoader } from '@react-three/fiber'
import { Suspense, useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { MapData } from '../map/mapData'
import { buildTerrain, terrainMeshHeight } from './terrainGrid'
import { QUALITY_PRESETS, useQuality } from './quality'
import { LANDING_RADIUS, LAUNCH_RADIUS } from './yachtChallenge'
import { alongsidePose, packageAlong, getChallenge, startChallenge, stepChallenge, dismissChallenge, useChallenge } from './challenge'
import { sailsSet } from './boat/docking'
import { getHelm } from './boat/helm'
import { getPods } from './boat/pods'
import { getHoist, getJibHoist, getSpinHoist } from './boat/sail'
import { enginesRunning, telemetry } from './boat/telemetry'
import { getVessel } from './boat/vessel'
import { buildCarGeometry } from './carGeometry'
import carAtlas from './cars.svg'

function ParkedCars({ file }: { file: boolean }) {
  const map = useLoader(THREE.TextureLoader, carAtlas)
  const geometry = useMemo(() => buildCarGeometry(file), [file])
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <mesh geometry={geometry}>
      <meshLambertMaterial map={map} vertexColors />
    </mesh>
  )
}

/** Keep the rest of the scene visible while the shared car texture loads. */
export function Cars({ file = false }: { file?: boolean }) {
  return (
    <Suspense fallback={null}>
      <ParkedCars file={file} />
    </Suspense>
  )
}

/** Cardboard parcel with a tape cross. Origin is the bottom centre. */
export function Crate() {
  return (
    <group>
      <mesh position={[0, 0.48, 0]}>
        <boxGeometry args={[1.25, 0.96, 1.15]} />
        <meshLambertMaterial color="#c9863a" />
      </mesh>
      <mesh position={[0, 0.48, 0]}>
        <boxGeometry args={[0.16, 0.98, 1.18]} />
        <meshLambertMaterial color="#f4f1ea" />
      </mesh>
      <mesh position={[0, 0.48, 0]} rotation={[0, Math.PI / 2, 0]}>
        <boxGeometry args={[0.16, 0.98, 1.28]} />
        <meshLambertMaterial color="#f4f1ea" />
      </mesh>
    </group>
  )
}

function DockMarker({ showPackage }: { showPackage: boolean }) {
  const challenge = useChallenge()
  const berth = challenge.target
  const gold = useMemo(() => new THREE.MeshBasicMaterial({ color: 0xf5c242 }), [])
  useEffect(() => () => gold.dispose(), [gold])
  if (!berth) return null
  const edge = 0.55
  const along = packageAlong(berth)
  return (
    <group position={[berth.x, berth.y + berth.height + 0.08, berth.z]} rotation={[0, berth.rotationY, 0]}>
      <mesh position={[0, 0.16, berth.thickness / 2]} material={gold}>
        <boxGeometry args={[berth.length, 0.22, edge]} />
      </mesh>
      <mesh position={[0, 0.16, -berth.thickness / 2]} material={gold}>
        <boxGeometry args={[berth.length, 0.22, edge]} />
      </mesh>
      <mesh position={[berth.length / 2, 0.16, 0]} material={gold}>
        <boxGeometry args={[edge, 0.22, berth.thickness]} />
      </mesh>
      <mesh position={[-berth.length / 2, 0.16, 0]} material={gold}>
        <boxGeometry args={[edge, 0.22, berth.thickness]} />
      </mesh>
      <group position={[berth.length * 0.38, 0, 0]}>
        <mesh position={[0, 4, 0]} material={gold}>
          <cylinderGeometry args={[0.12, 0.12, 8, 8]} />
        </mesh>
        <mesh position={[0, 8.4, 0]}>
          <octahedronGeometry args={[0.62, 0]} />
          <meshBasicMaterial color="#ffe08a" />
        </mesh>
      </group>
      {showPackage && (
        <group position={[along, -0.06, 0]}>
          {challenge.kind === 'ferry' ? <Cars /> : <Crate />}
        </group>
      )}
    </group>
  )
}

function DiveMarker({ map, x, z, diving }: { map: MapData; x: number; z: number; diving: boolean }) {
  const quality = useQuality()
  const ring = useMemo(() => {
    const terrain = buildTerrain(map, ...QUALITY_PRESETS[quality].terrainSegments)
    const geometry = new THREE.RingGeometry(LANDING_RADIUS - 0.6, LANDING_RADIUS, 64)
    geometry.rotateX(-Math.PI / 2)
    // Follow the rendered bed so neither side disappears into a slope.
    const points = geometry.attributes.position
    for (let i = 0; i < points.count; i++) {
      points.setY(i, terrainMeshHeight(terrain, x + points.getX(i), z + points.getZ(i)) + 0.12)
    }
    return geometry
  }, [map, quality, x, z])
  useEffect(() => () => ring.dispose(), [ring])
  return (
    <group position={[x, 0, z]}>
      {diving ? (
        <mesh geometry={ring}>
          <meshBasicMaterial color="#ffda65" side={THREE.DoubleSide} />
        </mesh>
      ) : (
        <>
          <mesh position={[0, 0.8, 0]} rotation-x={-Math.PI / 2}>
            <ringGeometry args={[LAUNCH_RADIUS - 2, LAUNCH_RADIUS, 96]} />
            <meshBasicMaterial color="#f5c242" transparent opacity={0.75} depthWrite={false} />
          </mesh>
          <mesh position={[0, 10, 0]}>
            <octahedronGeometry args={[5]} />
            <meshBasicMaterial color="#ffda65" />
          </mesh>
        </>
      )}
    </group>
  )
}

export function ChallengeMarkers({ map }: { map: MapData }) {
  const challenge = useChallenge()
  const site = challenge.yacht?.site
  if (site && challenge.phase !== 'done') {
    return <DiveMarker map={map} x={site.x} z={site.z} diving={challenge.phase === 'dive'} />
  }
  if (!challenge.target) return null
  return <DockMarker showPackage={challenge.cargo === 'dock'} />
}

/** Watches the hull and advances the run. Dev builds also expose the run on `window.__sailing`. */
export function ChallengeDirector() {
  const devApi = useRef<Record<string, unknown> | null>(null)

  useFrame((_, dt) => {
    if (import.meta.env.DEV) {
      if (!devApi.current) {
        devApi.current = {
          get pilot() { return getChallenge().pilot },
          get yacht() { return getChallenge().yacht },
          get phase() { return getChallenge().phase },
          get harbor() { return getChallenge().harborName },
          get target() { return getChallenge().target },
          get cargo() { return getChallenge().cargo },
          get dockCargo() { return getChallenge().dockCargo },
          get startedAt() { return getChallenge().startedAt },
          get finishedAt() { return getChallenge().finishedAt },
          alongside(side: 1 | -1 = 1) {
            const berth = getChallenge().target
            return berth ? alongsidePose(berth, side) : null
          },
          start: () => startChallenge(),
          dismiss: () => dismissChallenge(),
        }
      }
      const w = window as unknown as { __sailing?: Record<string, unknown> }
      const sailing = (w.__sailing ??= {})
      if (sailing.challenge !== devApi.current) sailing.challenge = devApi.current
    }
    const phase = getChallenge().phase
    if (phase !== 'pickup' && phase !== 'carry' && phase !== 'transfer') return
    if (!telemetry.ready) return
    const ferry = getVessel() === 'ferry'
    const helm = getHelm()
    const pods = getPods()
    const sails = getVessel() === 'sail' && sailsSet(getHoist(), getJibHoist(), getSpinHoist())
    const engines = ferry
      ? enginesRunning(pods.bowThrust, pods.sternThrust)
      : enginesRunning(helm.port, helm.starboard)
    stepChallenge({
      x: telemetry.x,
      z: telemetry.z,
      yaw: telemetry.yaw,
      speed: telemetry.speed,
      sway: telemetry.sway,
      yawRate: telemetry.yawRate,
      moored: telemetry.moored,
      engines,
      sails,
    }, dt, performance.now())
  })

  useEffect(() => {
    if (!import.meta.env.DEV) return
    return () => {
      const w = window as unknown as { __sailing?: Record<string, unknown> }
      if (w.__sailing?.challenge === devApi.current) delete w.__sailing.challenge
    }
  }, [])

  return null
}
