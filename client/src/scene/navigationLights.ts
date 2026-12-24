import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from 'react'
import * as THREE from 'three'
import { MAX_SAILORS } from '../net/protocol'
import type { DockPile } from './harborLayout'

type Mode = 'off' | 'sail' | 'power' | 'anchor'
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

// The white stern light covers 135 degrees astern. Boat-local +X is port, +Z forward.
const AFT_LIMIT = Math.cos(112.5 * Math.PI / 180)
const port = new THREE.Color(1, 0.012, 0.006)
const starboard = new THREE.Color(0.005, 1, 0.12)
const white = new THREE.Color(1, 0.96, 0.85)
const warm = new THREE.Color(1, 0.54, 0.19)

const lanternSize = 0.4

// One box per lit post, with the frame painted directly on the faces.
function createLanterns(caps: DockPile[], intensity: THREE.IUniform<number>) {
  const geometry = new THREE.BoxGeometry(lanternSize, lanternSize, lanternSize)
  const material = new THREE.ShaderMaterial({
    fog: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), intensity },
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec2 panel;
      varying float shade;
      void main() {
        panel = uv;
        shade = 0.78 + 0.22 * abs(normal.x);
        if (normal.y != 0.0) panel = vec2(0.0);
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float intensity;
      varying vec2 panel;
      varying float shade;
      void main() {
        vec2 edge = min(panel, 1.0 - panel);
        float glass = smoothstep(0.07, 0.10, min(edge.x, edge.y));
        vec3 pane = mix(vec3(0.36, 0.28, 0.17), vec3(1.0, 0.57, 0.16), intensity);
        gl_FragColor = vec4(shade * mix(vec3(0.035, 0.027, 0.021), pane, glass), 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })
  const lanterns = new THREE.InstancedMesh(geometry, material, caps.length)
  const matrix = new THREE.Matrix4()
  caps.forEach((p, i) => {
    matrix.makeRotationY(p.rotationY).setPosition(p.x, p.y + p.height + lanternSize / 2, p.z)
    lanterns.setMatrixAt(i, matrix)
  })
  return lanterns
}

// Small, depth-tested points give the lens a bright core and soft edge.
// They light no other surfaces and require no shadow map or bloom pass.
export function createLampBatch(posts: DockPile[]) {
  const caps = posts.filter(p => p.lamp)
  const intensityUniform = { value: 0 }
  const lanterns = createLanterns(caps, intensityUniform)
  // Each sailor can have a yacht and a surfaced tender in the water.
  const capacity = caps.length + 2 * 3 * MAX_SAILORS
  const geometry = new THREE.BufferGeometry()
  const positions = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3)
  const colors = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3)
  geometry.setAttribute('position', positions.setUsage(THREE.DynamicDrawUsage))
  geometry.setAttribute('color', colors.setUsage(THREE.DynamicDrawUsage))
  caps.forEach((p, i) => {
    positions.setXYZ(i, p.x, p.y + p.height + lanternSize / 2, p.z)
    colors.setXYZ(i, warm.r, warm.g, warm.b)
  })

  const material = new THREE.ShaderMaterial({
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexColors: true,
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      intensity: intensityUniform,
      dockCount: { value: caps.length },
    },
    vertexShader: /* glsl */ `
      uniform float intensity;
      uniform int dockCount;
      uniform float fogDensity;
      varying vec3 lamp;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        float range = length(view.xyz);
        lamp = color * intensity * (1.0 - smoothstep(220.0, 750.0, range));
        // Additive halos fade to black so they don't brighten the fog.
        float haze = fogDensity * range;
        lamp *= exp(-haze * haze);
        gl_PointSize = clamp(5.0 + 340.0 / max(range, 1.0), 5.0, 38.0);
        // Keep dock halos just in front of the opaque casing.
        if (gl_VertexID < dockCount) view.xyz *= 1.0 - ${lanternSize * 0.875} / max(range, 1.0);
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
    intensityUniform.value = intensity
    points.visible = intensity > 0
    if (!points.visible) return
    count = caps.length
    for (const { hull, mounts, mode } of fleet) {
      if (mode.current === 'off') continue
      const matrix = hull.matrixWorld
      if (mode.current === 'anchor') {
        // Two all-round white lights, with the aft one lower.
        add(matrix, mounts.mast, white)
        add(matrix, mounts.stern, white)
        continue
      }
      // Keep both rail lights on as the camera orbits. The depth test hides
      // a lamp only when the hull or another object blocks the view.
      add(matrix, mounts.port, port)
      add(matrix, mounts.port, starboard, true)
      eye.setFromMatrixPosition(camera.matrixWorld).sub(point.setFromMatrixPosition(matrix))
      // Measure the horizontal bearing in the hull's frame, including heel.
      const x = eye.dot(point.setFromMatrixColumn(matrix, 0))
      const z = eye.dot(point.setFromMatrixColumn(matrix, 2))
      if (z < AFT_LIMIT * Math.hypot(x, z)) {
        add(matrix, mounts.stern, white)
      } else if (mode.current === 'power') {
        add(matrix, mounts.mast, white)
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
  return { points, lanterns, fleet, update }
}
