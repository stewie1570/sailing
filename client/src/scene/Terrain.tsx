import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { MapData } from '../map/mapData'
import { environment } from './environment'
import { QUALITY_PRESETS, useQuality } from './quality'
import { buildTerrainGeometry } from './terrainGeometry'

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const fragmentShader = /* glsl */ `
  uniform sampler2D uColorMap;
  uniform sampler2D uDetailMap;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunIntensity;
  uniform vec3 uHemiSky;
  uniform vec3 uHemiGround;
  uniform float uFineDetail;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  #include <fog_pars_fragment>

  float hash21(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    return vnoise(p) * 0.55 + vnoise(p * 2.05) * 0.3 + vnoise(p * 4.1) * 0.15;
  }

  void main() {
    vec3 albedo = texture2D(uColorMap, vUv).rgb;

    float dist = distance(cameraPosition, vWorldPos);
    vec2 ground = vWorldPos.xz;
    // Procedural, so the clumps are not averaged away by the detail-map mips
    // when the shore is a few hundred metres off.
    float masses = fbm(ground / 42.0);
    float bushes = fbm(ground / 15.0 + 8.0);
    float inland = smoothstep(0.3, 2.0, vWorldPos.y);
    float thicket = smoothstep(0.44, 0.60, masses);
    float crown = smoothstep(0.56, 0.74, masses);
    float bush = smoothstep(0.46, 0.64, bushes);
    vec3 deep = vec3(0.36, 0.55, 0.30);
    vec3 sunlit = vec3(0.78, 1.16, 0.52);
    albedo = mix(albedo, albedo * deep, thicket * 0.9 * inland);
    albedo = mix(albedo, albedo * sunlit, crown * (1.0 - thicket) * 0.65 * inland);
    albedo = mix(albedo, albedo * mix(deep, sunlit, 0.55), bush * thicket * 0.55 * inland);

    // Finer shrubs beside the boat. They drop out before they speckle the far hills.
    float close = 1.0 - smoothstep(80.0, 640.0, dist);
    if (close > 0.02) {
      float sprigs = fbm(ground / 7.5 + 21.0);
      float clump = smoothstep(0.52, 0.7, sprigs);
      float gain = 0.5 + 0.5 * step(0.5, uFineDetail);
      float grain = texture2D(uDetailMap, ground / 24.0).r;
      albedo = mix(albedo, albedo * vec3(0.44, 0.66, 0.36) * (0.9 + 0.2 * grain), clump * inland * close * gain);
    }

    // Steep slopes read as rock; the lakebed is already coloured in the texture.
    vec3 n = normalize(vNormal);
    float slope = 1.0 - n.y;
    vec3 rock = vec3(0.30, 0.28, 0.25) * (0.86 + 0.28 * masses);
    albedo = mix(albedo, rock, smoothstep(0.28, 0.5, slope) * step(0.0, vWorldPos.y));

    float ndl = max(dot(n, uSunDir), 0.0);
    vec3 hemi = mix(uHemiGround, uHemiSky, n.y * 0.5 + 0.5);
    vec3 light = uSunColor * uSunIntensity * ndl + hemi;
    vec3 col = albedo * light;

    // Submerged terrain: dim with depth, but keep the upper lakebed light enough
    // to read once the surface is transparent.
    float depth = max(-vWorldPos.y, 0.0);
    col *= mix(1.0, 0.55, smoothstep(0.4, 18.0, depth));

    gl_FragColor = vec4(col, 1.0);
    #include <fog_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

export function Terrain({ map }: { map: MapData }) {
  const quality = useQuality()
  const preset = QUALITY_PRESETS[quality]

  const geometry = useMemo(
    () => buildTerrainGeometry(map, preset.terrainSegments[0], preset.terrainSegments[1]),
    [map, preset.terrainSegments],
  )

  const material = useMemo(() => {
    const mat = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uColorMap: { value: null },
          uDetailMap: { value: null },
          uSunDir: { value: environment.sunDirection },
          uSunColor: { value: environment.sunColor },
          uSunIntensity: { value: environment.sunIntensity },
          uHemiSky: { value: environment.hemiSky },
          uHemiGround: { value: environment.hemiGround },
          uFineDetail: { value: 1 },
        },
      ]),
    })
    // UniformsUtils.merge clones values; assign textures afterwards so they are shared, not cloned.
    mat.uniforms.uColorMap.value = map.textures.color
    mat.uniforms.uDetailMap.value = map.textures.detail
    return mat
  }, [map])

  useEffect(() => {
    material.uniforms.uFineDetail.value = preset.fineDetail ? 1 : 0
  }, [material, preset.fineDetail])

  return <mesh geometry={geometry} material={material} frustumCulled={false} />
}
