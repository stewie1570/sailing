import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import type { MapData } from '../map/mapData'
import { diveLightPower } from './boat/tritonView'
import { useVessel } from './boat/vessel'
import { chaseBody } from './cameraClip'
import { environment } from './environment'
import { QUALITY_PRESETS, useQuality } from './quality'
import { buildTerrainGeometry, terrainTiles } from './terrainGeometry'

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
  #ifdef TRITON
    uniform vec3 uLampOrigin;
    uniform vec3 uLampDirection;
    uniform float uPower;
  #endif
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  #include <fog_pars_fragment>

  void main() {
    vec3 albedo = texture2D(uColorMap, vUv).rgb;

    // One detail tap, same as before the shrub pass. The green clumps are in
    // the colour map, so the hills do not pay for per-pixel noise.
    float dist = distance(cameraPosition, vWorldPos);
    float detailFade = 1.0 - smoothstep(600.0, 3000.0, dist);
    float d1 = texture2D(uDetailMap, vWorldPos.xz / 55.0).r;
    float detail = mix(1.0, 0.72 + 0.56 * d1, detailFade * 0.8);
    if (uFineDetail > 0.5) {
      float d2 = texture2D(uDetailMap, vWorldPos.xz / 9.0).r;
      detail *= mix(1.0, 0.85 + 0.3 * d2, (1.0 - smoothstep(80.0, 500.0, dist)) * 0.8);
    }
    albedo *= detail;

    // Steep slopes read as rock; the lakebed is already coloured in the texture.
    vec3 n = normalize(vNormal);
    float slope = 1.0 - n.y;
    vec3 rock = vec3(0.30, 0.28, 0.25) * (0.7 + 0.6 * d1);
    albedo = mix(albedo, rock, smoothstep(0.28, 0.5, slope) * step(0.0, vWorldPos.y));

    float ndl = max(dot(n, uSunDir), 0.0);
    vec3 hemi = mix(uHemiGround, uHemiSky, n.y * 0.5 + 0.5);
    vec3 light = uSunColor * uSunIntensity * ndl + hemi;
    vec3 col = albedo * light;

    // Submerged terrain: dim with depth, but keep the upper lakebed light enough
    // to read once the surface is transparent.
    float depth = max(-vWorldPos.y, 0.0);
    col *= mix(1.0, 0.55, smoothstep(0.4, 18.0, depth));

    #ifdef TRITON
      // The map uses its own daylight shader. Apply the inspection light
      // here too, using the same source and direction as the scene spotlight.
      if (depth > 0.0 && uPower > 0.0) {
        vec3 ray = vWorldPos - uLampOrigin;
        float range = max(length(ray), 0.01);
        ray /= range;
        float beam = smoothstep(0.58, 0.94, dot(ray, uLampDirection));
        float falloff = 1.0 - smoothstep(5.0, 32.0, range);
        float grain = texture2D(uDetailMap, vWorldPos.xz / 2.4).r;
        vec3 bed = mix(albedo, vec3(0.36, 0.31, 0.21) * detail, 0.56) * (0.62 + grain * 0.78);
        vec3 ambient = vec3(0.13, 0.37, 0.46);
        float lamp = beam * falloff * (0.45 + max(0.0, dot(n, -ray))) * 2.1;
        col = mix(col, bed * (ambient + lamp), uPower * smoothstep(0.0, 1.0, depth));
      }
    #endif
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

export function Terrain({ map }: { map: MapData }) {
  const diving = useVessel() === 'triton'
  const lamp = useMemo(() => new THREE.SpotLight(0xe4faff, 0, 32, 0.95, 0.62, 1.4), [])
  const quality = useQuality()
  const preset = QUALITY_PRESETS[quality]

  const tiles = useMemo(
    () => terrainTiles(buildTerrainGeometry(map, ...preset.terrainSegments)),
    [map, preset.terrainSegments],
  )

  const material = useMemo(() => {
    return new THREE.ShaderMaterial({
      defines: diving ? { TRITON: 1 } : {},
      vertexShader,
      fragmentShader,
      fog: true,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uColorMap: { value: map.textures.color },
        uDetailMap: { value: map.textures.detail },
        uSunDir: { value: environment.sunDirection },
        uSunColor: { value: environment.sunColor },
        uSunIntensity: { value: environment.sunIntensity },
        uHemiSky: { value: environment.hemiSky },
        uHemiGround: { value: environment.hemiGround },
        uFineDetail: { value: 1 },
        uLampOrigin: { value: lamp.position },
        uLampDirection: { value: new THREE.Vector3() },
        uPower: { value: 0 },
      },
    })
  }, [map, diving, lamp])

  useFrame(() => {
    if (!diving) return
    const cabin = chaseBody()?.cabin
    const power = cabin ? diveLightPower(cabin.depth) : 0
    material.uniforms.uPower.value = power
    lamp.intensity = 125 * power
    if (!power || !cabin) return
    lamp.position.set(0, -0.44, 1.29).applyMatrix4(cabin.matrix)
    const direction = material.uniforms.uLampDirection.value.set(0, -0.48, 1).transformDirection(cabin.matrix)
    lamp.target.position.copy(lamp.position).add(direction)
  })

  useEffect(() => {
    material.uniforms.uFineDetail.value = preset.fineDetail ? 1 : 0
  }, [material, preset.fineDetail])

  return <>
    {tiles.map((geometry) => <mesh key={geometry.uuid} geometry={geometry} material={material} />)}
    {diving && <><primitive object={lamp} /><primitive object={lamp.target} /></>}
  </>
}
