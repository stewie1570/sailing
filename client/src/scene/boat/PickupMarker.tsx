import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import * as THREE from 'three'
import { PICKUP_RADIUS } from './cradle'
import { cradle } from './expeditionControls'
import { diveHeight } from './physics'

export function PickupMarker() {
  const ring = useRef<THREE.MeshBasicMaterial>(null)
  const group = useRef<THREE.Group>(null)
  useFrame(({ clock }) => {
    const { home, hold } = cradle
    group.current!.position.set(home.x, diveHeight(home.x, home.z, clock.elapsedTime) + 0.2, home.z)
    ring.current!.color.setHex(hold ? 0x8aff86 : 0x59ffdf)
    ring.current!.opacity = 0.8 + 0.18 * Math.sin(clock.elapsedTime * 3)
  })
  return <group ref={group} rotation-x={-Math.PI / 2}>
    <mesh renderOrder={11}>
      <ringGeometry args={[PICKUP_RADIUS - 0.32, PICKUP_RADIUS, 48]} />
      <meshBasicMaterial ref={ring} transparent depthWrite={false} side={THREE.DoubleSide} />
    </mesh>
    <mesh renderOrder={11}>
      <circleGeometry args={[PICKUP_RADIUS - 0.32, 48]} />
      <meshBasicMaterial color="#23fcd4" transparent opacity={0.19} depthWrite={false} />
    </mesh>
  </group>
}
