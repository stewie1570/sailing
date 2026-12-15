import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from 'react'
import * as THREE from 'three'
import { MAX_SAILORS } from '../net/protocol'
import type { DockPile } from './harborLayout'

type Mode = 'off' | 'sail' | 'power'
type Mounts = { port: THREE.Vector3; stern: THREE.Vector3; mast: THREE.Vector3 }
interface Vessel {
  hull: THREE.Object3D
  mounts: Mounts
  mode: RefObject<Mode>
}

export const FleetLights = createContext<Set<Vessel> | null>(null)

export function useRunningLights(hull: THREE.Object3D, mounts: Mounts) {
  const fleet = useContext(FleetLights)
  const mode = useRef<Mode>('off')
  useLayoutEffect(() => {
    const vessel = { hull, mounts, mode }
    fleet?.add(vessel)
    return () => { fleet?.delete(vessel) }
  }, [fleet, hull, mounts])
  return (next: Mode) => { mode.current = next }
}

// Each sidelight covers 112.5 degrees from dead ahead. The white stern
// light covers the remaining 135 degrees. Boat-local +X is port, +Z forward.
const AFT_LIMIT = Math.cos(112.5 * Math.PI / 180)
const port = new THREE.Color(1, 0.012, 0.006)
const starboard = new THREE.Color(0.005, 1, 0.12)
const white = new THREE.Color(1, 0.96, 0.85)
const warm = new THREE.Color(1, 0.54, 0.19)

// Small, depth-tested points give the lens a bright core and soft edge.
// They light no other surfaces and require no shadow map or bloom pass.
export function createLampBatch(posts: DockPile[]) {
  const caps = posts.filter(p => p.lamp)
  const capacity = caps.length + 3 * MAX_SAILORS
  const geometry = new THREE.BufferGeometry()
  const positions = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3)
  const colors = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3)
  geometry.setAttribute('position', positions.setUsage(THREE.DynamicDrawUsage))
  geometry.setAttribute('color', colors.setUsage(THREE.DynamicDrawUsage))
  caps.forEach((p, i) => {
    positions.setXYZ(i, p.x, p.y + p.height + 0.1, p.z)
    colors.setXYZ(i, warm.r, warm.g, warm.b)
  })

  const material = new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexColors: true,
    uniforms: { intensity: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform float intensity;
      varying vec3 lamp;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        float range = length(view.xyz);
        lamp = color * intensity * (1.0 - smoothstep(220.0, 750.0, range));
        gl_PointSize = clamp(5.0 + 340.0 / max(range, 1.0), 5.0, 38.0);
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 lamp;
      void main() {
        float r = length(gl_PointCoord * 2.0 - 1.0);
        float halo = max(1.0 - r, 0.0);
        float core = 1.0 - smoothstep(0.11, 0.26, r);
        gl_FragColor = vec4(lamp * (core + 0.45 * halo * halo), 1.0);
      }
    `,
  })
  const points = new THREE.Points(geometry, material)
  points.name = 'navigation-lamps'
  points.frustumCulled = false
  points.renderOrder = 11 // after the transparent lake
  const attributes = [positions, colors]
  const fleet = new Set<Vessel>()
  const eye = new THREE.Vector3()
  const point = new THREE.Vector3()
  let count = caps.length

  function add(matrix: THREE.Matrix4, mount: THREE.Vector3, color: THREE.Color, mirror = false) {
    point.copy(mount)
    if (mirror) point.x *= -1
    point.applyMatrix4(matrix)
    positions.setXYZ(count, point.x, point.y, point.z)
    colors.setXYZ(count, color.r, color.g, color.b)
    count++
  }

  function update(camera: THREE.Camera, intensity: number) {
    points.visible = intensity > 0
    if (!points.visible) return
    material.uniforms.intensity.value = intensity
    count = caps.length
    for (const { hull, mounts, mode } of fleet) {
      if (mode.current === 'off') continue
      const matrix = hull.matrixWorld
      eye.setFromMatrixPosition(camera.matrixWorld).sub(point.setFromMatrixPosition(matrix))
      // Measure the horizontal bearing in the hull's frame, including heel.
      const x = eye.dot(point.setFromMatrixColumn(matrix, 0))
      const z = eye.dot(point.setFromMatrixColumn(matrix, 2))
      if (z < AFT_LIMIT * Math.hypot(x, z)) {
        add(matrix, mounts.stern, white)
      } else {
        // Narrow overlap so an observer dead ahead sees both lights.
        if (x >= -0.02 * z) add(matrix, mounts.port, port)
        if (x <= 0.02 * z) add(matrix, mounts.port, starboard, true)
        if (mode.current === 'power') add(matrix, mounts.mast, white)
      }
    }
    geometry.setDrawRange(0, count)
    if (count > caps.length) {
      for (const attr of attributes) {
        attr.addUpdateRange(caps.length * 3, (count - caps.length) * 3)
        attr.needsUpdate = true
      }
    }
  }
  return { points, fleet, update }
}
