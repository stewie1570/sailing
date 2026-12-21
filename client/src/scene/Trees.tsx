import { useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { MapData } from '../map/mapData'
import { QUALITY_PRESETS, useQuality } from './quality'
import { buildLod, retarget } from './treeLod'

/** Camera movement, in metres, before the near and far sets are rebuilt. */
const LOD_MOVE = 25

export function Trees({ map }: { map: MapData }) {
  const quality = useQuality()
  const { treeFraction, terrainSegments } = QUALITY_PRESETS[quality]
  const camera = useThree((s) => s.camera)
  const lod = useMemo(() => buildLod(map, treeFraction, terrainSegments), [map, treeFraction, terrainSegments])
  const anchor = useRef(new THREE.Vector3(Number.NaN, Number.NaN, Number.NaN))
  const lodRef = useRef(lod)

  useFrame(() => {
    if (lodRef.current !== lod) {
      lodRef.current = lod
      anchor.current.set(Number.NaN, Number.NaN, Number.NaN)
    }
    const cam = camera.position
    const moved = anchor.current.distanceToSquared(cam)
    if (moved < LOD_MOVE * LOD_MOVE) return
    anchor.current.copy(cam)
    for (const tile of lod.tiles) retarget(tile, cam)
  })

  return <primitive object={lod.group} />
}
