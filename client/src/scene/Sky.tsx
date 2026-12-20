import { useFrame } from '@react-three/fiber'
import { useMemo } from 'react'
import * as THREE from 'three'
import { environment, skyGlsl, skyUniforms } from './environment'
import { OPAQUE_HORIZON } from './fog'

const vertexShader = /* glsl */ `
  varying vec3 vDir;
  void main() {
    // Draw the dome in view space, centred on the camera, and recover the
    // world direction from the view rotation. Following the camera with a
    // world-space mesh jitters: the boat is kilometres from the origin, and
    // the dome was a frame behind the camera, so the clouds shook whenever
    // the hull moved. No transpose(): this shader is GLSL 1.
    mat3 viewRot = mat3(viewMatrix);
    vDir = vec3(dot(viewRot[0], position), dot(viewRot[1], position), dot(viewRot[2], position));
    gl_Position = projectionMatrix * vec4(position, 1.0);
    gl_Position.z = gl_Position.w * 0.999995; // sit behind opaque terrain so early-Z skips covered sky pixels
  }
`

const fragmentShader = /* glsl */ `
  uniform sampler2D uCloudMap;
  uniform float uTime;
  uniform float uFogAmount;
  uniform vec3 fogColor;
  uniform vec3 uTint;
  varying vec3 vDir;
  ${skyGlsl}

  void main() {
    vec3 dir = normalize(vDir);
    vec3 col = skyColor(dir, true);

    // Sparse stars on a seamless projection of the upper hemisphere.
    // Draw them before the clouds, fading into the haze at the horizon.
    if (uTint.r < 0.3 && dir.y > 0.03) {
      vec2 grid = 170.0 * dir.xz / (1.0 + dir.y);
      vec3 hash = fract(floor(grid).xyx * vec3(0.1031, 0.1030, 0.0973));
      hash += dot(hash, hash.yzx + 33.33);
      vec3 seed = fract((hash.xxy + hash.yzz) * hash.zyx);
      vec2 offset = fract(grid) - (0.2 + 0.6 * seed.xy);
      float star = smoothstep(0.97, 1.0, seed.z) * (1.0 - smoothstep(0.01, 0.16, length(offset)));
      col += star * smoothstep(0.03, 0.25, dir.y) * (0.3 - uTint.r) * 3.0;
    }

    // Cheap cloud layer: project the view ray onto a plane 1500 m up and sample tiling noise twice.
    if (dir.y > 0.01) {
      vec2 p = dir.xz / dir.y * 1.5;
      float dens = texture2D(uCloudMap, p * 0.03 + vec2(uTime * 0.0015, uTime * 0.0006)).r;
      dens = dens * 0.65 + 0.35 * texture2D(uCloudMap, p * 0.11 + vec2(-uTime * 0.003, uTime * 0.001)).r;
      float cloud = smoothstep(0.52, 0.72, dens);
      float horizonFade = smoothstep(0.01, 0.12, dir.y);
      cloud *= horizonFade;
      // lit from the sun side, grey underneath
      float lit = 0.6 + 0.4 * uSunColor.r * max(dot(dir, uSunDir), 0.0);
      vec3 cloudCol = mix(vec3(0.55, 0.6, 0.68), vec3(1.05, 1.0, 0.95), lit);
      col = mix(col, cloudCol * uTint, cloud * 0.9);
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Meet the lake at the same display colour, veiling clouds and stars last.
    float veil = smoothstep(0.0, ${OPAQUE_HORIZON}, uFogAmount) * (1.0 - smoothstep(0.0, 0.35, dir.y));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, mix(veil, 1.0, uFogAmount));
  }
`

export function Sky({ cloudMap }: { cloudMap: THREE.Texture }) {
  const material = useMemo(() => {
    const mat = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      fog: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      uniforms: {
        ...skyUniforms(),
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uFogAmount: { value: 0 },
        uCloudMap: { value: cloudMap },
        uTime: { value: 0 },
        uTint: { value: environment.tint },
      },
    })
    return mat
  }, [cloudMap])

  useFrame((state) => {
    material.uniforms.uFogAmount.value = environment.fogAmount
    material.uniforms.uTime.value = state.clock.elapsedTime
  })

  return (
    <mesh material={material} renderOrder={5} frustumCulled={false}>
      <sphereGeometry args={[1, 48, 24]} />
    </mesh>
  )
}
