import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useRunningLights } from '../navigationLights'
import type { MapData } from '../../map/mapData'
import { createFerryDockingTimer } from './docking'
import { POD_SCREW_OFFSET } from './wash'
import { useHullMotion } from './useHullMotion'
import { remoteShip, shipIsFresh, useRemoteShipIds, useShipKind } from '../../net/session'
import { FERRY_LIGHTS, POD_Y, POD_Z, buildFerry, buildPod, buildPodScrew, buildWheelhouse } from './ferryGeometry'
import { RemoteExpedition } from './Expedition'
import { expedition } from './vessel'
import { RemoteMotorboat } from './Motorboat'
import { useRemotePose } from './useRemotePose'
import { RemoteBoat, makeNameSprite, retitle } from './RemoteBoat'

function disposeMesh(mesh: THREE.Mesh) {
  mesh.geometry.dispose()
  const material = mesh.material
  if (Array.isArray(material)) material.forEach((item) => item.dispose())
  else material.dispose()
}

/**
 * Someone else's ferry, posed from the snapshot they publish.
 * The pods yaw and the screws spin from that snapshot. This mesh does not
 * step their dynamics.
 */
export function RemoteFerry({ playerId, map }: { playerId: string; map: MapData }) {
  const { group, attitude, lines, wash, rideWaves, setVisible } = useHullMotion(map, 'ferry')
  const stepDocking = useMemo(() => createFerryDockingTimer(), [])
  const hull = useMemo(() => buildFerry(), [])
  const showLights = useRunningLights(hull, FERRY_LIGHTS)
  const house = useMemo(() => buildWheelhouse(), [])
  const bowPod = useMemo(() => buildPod(), [])
  const sternPod = useMemo(() => buildPod(), [])
  const bowScrew = useMemo(() => buildPodScrew(), [])
  const sternScrew = useMemo(() => buildPodScrew(), [])
  const nameTag = useMemo(() => makeNameSprite('Sailor', 8.4, 11), [])
  const bowRef = useRef<THREE.Group>(null)
  const sternRef = useRef<THREE.Group>(null)
  const bowSpinRef = useRef<THREE.Group>(null)
  const sternSpinRef = useRef<THREE.Group>(null)
  const titled = useRef('Sailor')
  const interpolate = useRemotePose()

  useEffect(() => {
    return () => {
      for (const mesh of [hull, house, bowPod, sternPod, bowScrew, sternScrew]) disposeMesh(mesh)
      const material = nameTag.material as THREE.SpriteMaterial
      material.map?.dispose()
      material.dispose()
    }
  }, [hull, house, bowPod, sternPod, bowScrew, sternScrew, nameTag])

  useFrame((state, delta) => {
    showLights('off')
    const ship = remoteShip(playerId)
    const fresh = !!ship && shipIsFresh(playerId)
    setVisible(fresh)
    if (!fresh) return
    if (ship.name !== titled.current) {
      titled.current = ship.name
      retitle(nameTag, ship.name)
    }
    const step = Math.min(Math.max(delta, 0), 0.1)
    const pose = interpolate(ship, step)
    const sink = ship.sink || 0
    const time = state.clock.elapsedTime
    // Like the sloop, use the published motion for docking and the interpolated hull for the ropes.
    const docking = stepDocking(time, sink ? [] : lines.docks, { ...ship, yawRate: 0 }, {
      bowThrust: ship.bowThrust ?? 0,
      sternThrust: ship.sternThrust ?? 0,
    })
    const dock = docking?.state === 'moored' && !ship.speed && !ship.sway ? docking.dock : null
    showLights(dock || sink ? 'off' : 'power')
    const bowAz = ship.bowAz || 0
    const sternAz = ship.sternAz || 0
    wash.pods(pose, time, bowAz, ship.bowThrust ?? 0, sternAz, ship.sternThrust ?? 0)
    rideWaves(pose, time, pose.sink, dock)
    if (bowRef.current) bowRef.current.rotation.y = bowAz + Math.PI
    if (sternRef.current) sternRef.current.rotation.y = sternAz + Math.PI
    if (bowSpinRef.current) bowSpinRef.current.rotation.z += (ship.bowThrust || 0) * 14 * step
    if (sternSpinRef.current) sternSpinRef.current.rotation.z += (ship.sternThrust || 0) * 14 * step
  })

  return (
    <group ref={group}>
      <primitive object={lines.mesh} />
      <primitive object={nameTag} />
      <group ref={attitude}>
        <primitive object={hull} />
        <primitive object={house} />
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

/** The mesh matches the kind on the packet. Until a packet arrives, nothing is drawn. */
export function RemoteFleet({ map }: { map: MapData }) {
  const ids = useRemoteShipIds()
  return (
    <>
      {ids.map((id) => (
        <RemoteHull key={id} playerId={id} map={map} />
      ))}
    </>
  )
}

function RemoteHull({ playerId, map }: { playerId: string; map: MapData }) {
  const kind = useShipKind(playerId)
  if (expedition(kind)) return <RemoteExpedition key={kind} playerId={playerId} map={map} kind={kind} />
  if (kind === 'motor') return <RemoteMotorboat playerId={playerId} map={map} />
  if (kind === 'ferry') return <RemoteFerry playerId={playerId} map={map} />
  if (kind === 'sail') return <RemoteBoat playerId={playerId} map={map} />
  return null
}
