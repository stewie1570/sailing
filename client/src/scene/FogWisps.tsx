import { useFrame } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { getWind } from './boat/wind'
import { environment } from './environment'

// An 8 by 8 patch with one instance per 8.5 m cell. Leave room for a
// complete fade before wrapping to the opposite side.
const GRID = 8
const SPAN = GRID * 8.5
const RANGE = SPAN / 2 - 1

// Repeat a patch of ribbons across the lake. Each instance draws only its
// nearest copy so the boat travels through the wisps as they drift.
const vertexShader = /* glsl */ `
  uniform vec2 uDrift;
  uniform float uTime;
  uniform float uStrength;
  varying vec2 vUv;
  varying vec2 vNoise;
  varying float vOpacity;

  void main() {
    float id = float(gl_InstanceID);
    const float grid = ${GRID.toFixed(1)};
    const float span = ${SPAN.toFixed(1)};
    vec2 cell = vec2(mod(id, grid), floor(id / grid));
    vec4 seed = fract((id + 1.0) * vec4(0.754877, 0.56984, 0.41421, 0.61803));
    vec2 centre = (cell + seed.xy) * (span / grid) + uDrift;
    vec2 offset = mod(centre - cameraPosition.xz + span * 0.5, span) - span * 0.5;
    float height = 1.1 + 2.3 * seed.z;
    vec3 relative = vec3(offset.x, height - cameraPosition.y, offset.y);
    vec3 view = mat3(viewMatrix) * relative;

    // Fade before wrapping. Drop near-eye ribbons before they can fill the screen.
    float fade = smoothstep(3.0, 8.0, -view.z) * (1.0 - smoothstep(22.0, ${RANGE.toFixed(1)}, length(relative)));
    if (fade <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    // Bend each strip at its vertices and let the cloud texture drift through it.
    float phase = seed.w * 6.28 + uTime * (0.4 + 0.3 * seed.y);
    float curl = sin(phase + uv.x * 7.0) + 0.45 * sin(uv.x * 14.0 - phase);
    vec2 size = vec2(10.0 + 8.0 * seed.w, 2.0 + 1.5 * seed.x);
    vec2 shape = position.xy * size;
    shape.y += 0.58 * curl;
    view.xy += shape * min(1.0, -view.z / 12.0);
    vUv = uv;
    // Keep the moving sample inside the texture to avoid seams at its edges.
    vec2 drift = vec2(0.08 * sin(phase), 0.16 * cos(phase));
    vNoise = vec2(0.09, 0.18) + seed.xy * vec2(0.14, 0.32) + uv * vec2(0.68, 0.32) + drift;
    vOpacity = uStrength * fade * (0.65 + 0.35 * seed.y);
    gl_Position = projectionMatrix * vec4(view, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  uniform sampler2D uDetail;
  uniform vec3 fogColor;
  varying vec2 vUv;
  varying vec2 vNoise;
  varying float vOpacity;

  void main() {
    vec2 p = 2.0 * vUv - 1.0;
    float veil = 1.0 - smoothstep(0.0, 1.0, dot(p, p));
    float noise = texture2D(uDetail, vNoise).r;
    float steam = smoothstep(0.35, 0.65, noise);
    gl_FragColor = vec4(fogColor * 1.15, vOpacity * veil * steam);
  }
`

export function FogWisps({ detail }: { detail: THREE.Texture }) {
  const mesh = useRef<THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>>(null)
  const initialUniforms = useMemo(() => ({
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    uDrift: { value: new THREE.Vector2() },
    uTime: { value: 0 },
    uStrength: { value: 0 },
    uDetail: { value: detail },
  }), [detail])

  useFrame(({ camera }, delta) => {
    const batch = mesh.current!
    batch.visible = environment.fogAmount > 0 && camera.position.y < RANGE + 4
    if (!batch.visible) return
    const { uniforms } = batch.material
    const wind = getWind()
    const dt = Math.min(delta, 0.25)
    const step = wind.speed * 0.2 * dt
    const drift = uniforms.uDrift.value
    drift.x = (drift.x + Math.sin(wind.blowYaw) * step) % SPAN
    drift.y = (drift.y + Math.cos(wind.blowYaw) * step) % SPAN
    uniforms.uTime.value += dt
    uniforms.uStrength.value = 0.6 * environment.fogAmount
  })

  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, GRID * GRID]} frustumCulled={false} renderOrder={12}>
      <planeGeometry args={[1, 1, 8, 1]} />
      <shaderMaterial uniforms={initialUniforms} vertexShader={vertexShader} fragmentShader={fragmentShader}
        fog transparent depthWrite={false} />
    </instancedMesh>
  )
}
