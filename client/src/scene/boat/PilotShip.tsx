import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import type { MapData } from '../../map/mapData'
import { useRunningLights } from '../navigationLights'
import { PLATFORM_FACE, type PilotRun } from '../pilotChallenge'
import { buildEclipse, buildPilotDocks, expeditionLights } from './expeditionGeometry'
import { buildFerry, FERRY_DECK_Y, FERRY_HALF_BEAM, FERRY_LIGHTS } from './ferryGeometry'
import { buildPilot } from './motorGeometry'
import { disposeMesh } from './meshParts'
import { disposeNameSprite, makeNameSprite } from './nameSprite'
import { useHullMotion } from './useHullMotion'

export function Pilot() {
  const mesh = useMemo(() => buildPilot(), [])
  useEffect(() => () => disposeMesh(mesh), [mesh])
  return <primitive object={mesh} />
}

export function PilotShip({ map, pilot, delivered }: { map: MapData; pilot: PilotRun; delivered: boolean }) {
  const ferry = pilot.target === 'ferry'
  const hull = useMemo(() => ferry ? buildFerry({ pilotLadders: true, wheelhouse: true }) : buildEclipse(), [ferry])
  const docks = useMemo(() => ferry ? [] : buildPilotDocks(), [ferry])
  const tag = useMemo(() => ferry ? makeNameSprite('Ferry', 8.4, 11) : makeNameSprite('Supriya', 38, 28), [ferry])
  const lights = useRunningLights(hull, ferry ? FERRY_LIGHTS : expeditionLights.eclipse)
  const { group, attitude, rideWaves } = useHullMotion(map, pilot.target)
  useEffect(() => () => {
    disposeMesh(hull)
    docks.forEach(disposeMesh)
    disposeNameSprite(tag)
  }, [hull, docks, tag])
  useFrame(({ clock }) => {
    rideWaves(pilot.ship, clock.elapsedTime, 0, null)
    lights(pilot.ship.speed ? 'power' : 'off')
  })
  return (
    <group ref={group}>
      <group ref={attitude}>
        <primitive object={hull} />
        {docks.map(mesh => <primitive key={mesh.name} object={mesh} />)}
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
