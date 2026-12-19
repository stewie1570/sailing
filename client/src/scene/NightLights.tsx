import { useThree } from '@react-three/fiber'
import { useLayoutEffect, useMemo, type ReactNode } from 'react'
import type { Scene } from 'three'
import { environment } from './environment'
import type { DockPile } from './harborLayout'
import { createLampBatch, FleetLights } from './navigationLights'

export function NightLights({ posts, children }: { posts: DockPile[]; children: ReactNode }) {
  const scene = useThree(state => state.scene)
  const batch = useMemo(() => createLampBatch(posts), [posts])
  useLayoutEffect(() => attachLamps(scene, batch), [batch, scene])

  return (
    <FleetLights value={batch.fleet}>
      {children}
      <primitive object={batch.lanterns} />
      <primitive object={batch.points} />
    </FleetLights>
  )
}

function attachLamps(scene: Scene, batch: ReturnType<typeof createLampBatch>) {
  // All boats and the camera have their final world matrices here, just
  // before Three collects visible objects and uploads the point buffer.
  const previous = scene.onBeforeRender
  scene.onBeforeRender = function (renderer, world, camera, ...rest) {
    previous.call(this, renderer, world, camera, ...rest)
    batch.update(camera, environment.lampIntensity)
  }
  return () => {
    scene.onBeforeRender = previous
    batch.lanterns.dispose()
    batch.lanterns.geometry.dispose()
    batch.lanterns.material.dispose()
    batch.points.geometry.dispose()
    batch.points.material.dispose()
  }
}
