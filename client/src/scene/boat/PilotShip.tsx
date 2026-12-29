import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import type { MapData } from '../../map/mapData'
import { useRunningLights } from '../navigationLights'
import { PLATFORM_FACE, PLATFORM_LENGTH, type PilotRun } from '../pilotChallenge'
import { buildEclipse, expeditionLights } from './expeditionGeometry'
import { buildFerry, buildWheelhouse, FERRY_DECK_Y, FERRY_HALF_BEAM, FERRY_LIGHTS } from './ferryGeometry'
import { buildPilot } from './motorGeometry'
import { disposeMesh } from './meshParts'
import { disposeNameSprite, makeNameSprite } from './nameSprite'
import { useHullMotion } from './useHullMotion'

const end = PLATFORM_LENGTH / 2
export function Pilot() {
  const mesh = useMemo(() => buildPilot(), [])
  useEffect(() => () => disposeMesh(mesh), [mesh])
  return <primitive object={mesh} />
}

function PilotDock({ side }: { side: number }) {
  return (
    <group position={[side * (PLATFORM_FACE - 1.25), 0, 0]}>
      <mesh position={[0, 0.35, 0]}>
        <boxGeometry args={[2.5, 0.9, PLATFORM_LENGTH]} />
        <meshLambertMaterial color="#965e36" />
      </mesh>
      <mesh position={[side * 1.1, 0.52, 0]}>
        <boxGeometry args={[0.32, 0.76, PLATFORM_LENGTH + 0.02]} />
        <meshBasicMaterial color="#f5c242" />
      </mesh>
      {[-1, 1].map(sign => (
        <mesh key={sign} position={[side, 1.55, sign * (end - 0.25)]}>
          <cylinderGeometry args={[0.14, 0.14, 1.5, 8]} />
          <meshBasicMaterial color="#ffe08a" />
        </mesh>
      ))}
      <mesh position={[0, 2.1, 0]}>
        <boxGeometry args={[0.3, 2.6, 1.7]} />
        <meshLambertMaterial color="#19384c" />
      </mesh>
      <mesh position={[side * 0.16, 3.9, 0]}>
        <octahedronGeometry args={[0.48]} />
        <meshBasicMaterial color="#ffda65" />
      </mesh>
    </group>
  )
}

export function PilotShip({ map, pilot, delivered }: { map: MapData; pilot: PilotRun; delivered: boolean }) {
  const ferry = pilot.target === 'ferry'
  const hull = useMemo(() => ferry ? buildFerry({ pilotLadders: true }) : buildEclipse(), [ferry])
  const house = useMemo(() => ferry ? buildWheelhouse() : null, [ferry])
  const tag = useMemo(() => ferry ? makeNameSprite('Ferry', 8.4, 11) : makeNameSprite('Supriya', 38, 28), [ferry])
  const lights = useRunningLights(hull, ferry ? FERRY_LIGHTS : expeditionLights.eclipse)
  const { group, attitude, rideWaves } = useHullMotion(map, pilot.target)
  useEffect(() => () => {
    disposeMesh(hull)
    if (house) disposeMesh(house)
    disposeNameSprite(tag)
  }, [hull, house, tag])
  useFrame(({ clock }) => {
    rideWaves(pilot.ship, clock.elapsedTime, 0, null)
    lights(pilot.ship.speed ? 'power' : 'off')
  })
  return (
    <group ref={group}>
      <group ref={attitude}>
        <primitive object={hull} />
        {house ? <primitive object={house} /> : <><PilotDock side={1} /><PilotDock side={-1} /></>}
        {delivered && pilot.side && (
          <group position={ferry
            ? [pilot.side * (FERRY_HALF_BEAM - 0.65), FERRY_DECK_Y, 0]
            : [pilot.side * (PLATFORM_FACE - 0.65), 0.8, -1.5]}>
            <Pilot />
          </group>
        )}
      </group>
      <primitive object={tag} />
    </group>
  )
}
