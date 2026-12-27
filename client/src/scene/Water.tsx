import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, type ReactNode } from 'react'
import * as THREE from 'three'
import type { MapData } from '../map/mapData'
import { bubble } from './boat/tritonView'
import { chaseBody } from './cameraClip'
import { environment, skyGlsl, skyUniforms } from './environment'
import { SWELL_RATE } from './boat/physics'
import { washGlsl } from './boat/wash'
import { useVessel } from './boat/vessel'
import { getWind } from './boat/wind'
import { createWakeBatch, createWakeMap, FleetWakes, wakeGlsl } from './hullWake'
import { QUALITY_PRESETS, useQuality } from './quality'
import { GRID_STEP, SURFACE_WAVES, waterGeometry, writeSurfaceWaves } from './waterSurface'

const RIPPLE_STRENGTH = 0.57

const waterGlsl = /* glsl */ `
  ${wakeGlsl}
  uniform sampler2D uDepthMap;
  uniform sampler2D uDetailMap;
  uniform vec2 uMapOrigin;
  uniform vec2 uMapSize;
  uniform float uDepthOffset;
  uniform float uDepthRange;
  varying vec3 vWorldPos;
  varying vec3 vWave; // surface slope in xz and height above the swell
  varying float vGust;

  float depthAt(vec2 p) {
    vec2 uv = (p - uMapOrigin) / uMapSize;
    bool outside = any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)));
    return outside ? 40.0 : texture2D(uDepthMap, uv).r * uDepthRange - uDepthOffset;
  }

  float shelter(float depth) {
    return mix(0.35, 1.0, clamp(depth / 6.0, 0.0, 1.0));
  }
`

const vertexShader = /* glsl */ `
  ${waterGlsl}
  uniform vec4 uWaves[${SURFACE_WAVES}];
  uniform float uSwellTime;
  #include <fog_pars_vertex>

  // Match swell() in physics.ts. Only the phase offset varies across the lake.
  float swell(vec2 p) {
    float a = sin(dot(p, vec2(0.0031, 0.0022)));
    float b = sin(dot(p, vec2(-0.0017, 0.0026)));
    float phase = a * 1.15 + b * 0.8;
    return 0.07 * sin(dot(p, vec2(0.021, 0.013))) * sin(uSwellTime * 0.26 + phase)
         + 0.05 * sin(dot(p, vec2(-0.011, 0.027))) * sin(uSwellTime * 0.18 + phase * 0.67 + 1.7);
  }

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    // Move by whole cells. Shared vertices sample the same world positions
    // when the camera moves. Keep the whole map covered even in an orbital view.
    vec2 focus = clamp(cameraPosition.xz, uMapOrigin, uMapOrigin + uMapSize);
    float stepSize = ${GRID_STEP.toFixed(1)};
    wp.xz += floor(focus / stepSize + 0.5) * stepSize;
    wp.y += swell(wp.xz);

    // Beyond the dense grid the short waves would alias. Fade their height
    // and analytic slope together, leaving the long swell and fine ripples.
    float weight = 1.0 - smoothstep(38.0, 54.0, length(wp.xyz - cameraPosition));
    vWave = vec3(0.0);
    vGust = 0.5;
    if (weight > 0.0) {
      // Sample broad wind patches once per nearby vertex.
      vGust = mix(vGust, texture2D(uDetailMap, wp.xz / 420.0).r, weight);
      for (int i = 0; i < ${SURFACE_WAVES}; i++) {
        vec4 w = uWaves[i];
        float phase = dot(w.xy, wp.xz) + w.z;
        vWave += w.w * vec3(w.xy * cos(phase), sin(phase));
      }
      vWave *= weight * shelter(depthAt(wp.xz));
      wp.y += vWave.z;
    }
    // The lake carries the displacement. Resolve the nearest hull's narrow
    // crests per pixel below. The rest share the wind waves' vertex shading.
    vWake = vec3(0.0);
    if (uWakeCount > 0) {
      vWake = wakeCoords(wp.xz, 0);
      if (weight > 0.0) {
        vec4 wakes = vec4(0.0);
        for (int i = 1; i < uWakeCount; i++) wakes += hullWave(wakeCoords(wp.xz, i), i);
        wp.y += weight * (wakes.w + hullWave(vWake, 0).w);
        vWave += weight * wakes.xyz;
      }
    }
    vWorldPos = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`

const fragmentShader = /* glsl */ `
  ${washGlsl}
  uniform vec2 uRippleOffset;
  ${waterGlsl}
  uniform vec3 uTint;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform float uSunIntensity;
  uniform float uPixelAngle;  // radians subtended by one pixel
  uniform sampler2D uNormalMap;
  uniform float uRippleStrength;
  #ifdef TRITON
    uniform mat4 uWorldToBubble;
    uniform bool uClipBubble;
  #endif
  #include <fog_pars_fragment>
  ${skyGlsl}

  // Two scales of detail. Oscillate the fine layer around its rest position
  // to keep the surface moving between crests without a steady texture drift.
  vec2 rippleSlope(vec2 p) {
    vec2 coarse = texture2D(uNormalMap, p / 68.0).xy * 2.0 - 1.0;
    vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * p + uRippleOffset * vGust;
    vec2 fine = texture2D(uNormalMap, q / 14.0).xy * 2.0 - 1.0;
    return 0.3 * coarse + 0.22 * fine;
  }

  void main() {
    // Depth under this point of the surface (negative over land).
    float depth = depthAt(vWorldPos.xz);
    if (depth <= -0.6) discard;

    #ifdef TRITON
      // Keep the waterline outside the pressure dome when surfacing.
      if (uClipBubble) {
        vec3 bubble = (uWorldToBubble * vec4(vWorldPos, 1.0)).xyz;
        if (dot(bubble, bubble) < 1.0) discard;
      }
    #endif
    if (!gl_FrontFacing) {
      // Let the wave field catch light overhead and fade the far side
      // of the surface into exactly the same haze as the lakebed.
      vec3 view = normalize(vWorldPos - cameraPosition);
      vec2 slope = vWave.xy + rippleSlope(vWorldPos.xz) * uRippleStrength;
      float sky = max(0.0, dot(view, normalize(vec3(-slope.x, 1.0, -slope.y))));
      vec3 transmission = vec3(0.025, 0.26, 0.32) * (0.3 + sky * sky * 1.8);
      gl_FragColor = vec4(transmission, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <fog_fragment>
      return;
    }
    vec3 toCam = cameraPosition - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / dist;

    // Approximate ground footprint of one pixel (metres): grows with distance and at grazing angles.
    float foot = dist * uPixelAngle / max(V.y, 0.04);
    float rippleFade = 1.0 - smoothstep(3000.0, 9000.0, dist);
    vec3 wave = vWave;
    if (uWakeCount > 0) wave += hullWave(vWake, 0).xyz;
    vec2 slope = 1.4 * wave.xy;
    float whitecap = 0.0;
    float aeration = uHasWash ? washAt(vWorldPos.xz) : 0.0;
    if (rippleFade > 0.001) {
      // Rock fine detail with the passing crest. A little froth catches on
      // rough patches at the highest crests, using the same ripple samples.
      vec2 ripples = rippleSlope(vWorldPos.xz + 5.0 * vWave.xy);
      float crest = smoothstep(0.075, 0.19, wave.z);
      whitecap = crest * smoothstep(0.008, 0.055, dot(ripples, ripples));
      slope += ripples * uRippleStrength * rippleFade * mix(0.7, 1.4, vGust) * shelter(depth);
    }
    if (aeration > 0.001) {
      vec2 churn = texture2D(uNormalMap, (vWorldPos.xz + uRippleOffset * 2.0) / 22.0).xy * 2.0 - 1.0;
      slope += churn * (0.45 * aeration);
      float bubbles = smoothstep(0.008, 0.18, dot(churn, churn));
      whitecap = max(whitecap, aeration * (0.25 + 1.05 * bubbles));
    }
    // Where ripples are no longer resolved the surface should still read as rough, not mirror-flat:
    // broaden the specular lobe instead (see below).
    float roughness = clamp(foot / 4.0, 0.0, 1.0);
    vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));

    // Fresnel (Schlick), n = 1.33
    float cosT = max(dot(N, V), 0.0);
    float omc = 1.0 - cosT;
    float omc2 = omc * omc;
    float F = 0.02 + 0.98 * (omc2 * omc2 * omc);

    vec3 R = reflect(-V, N);
    R.y = abs(R.y); // never reflect below the horizon
    vec3 reflection = skyColor(R, false);
    // sun glitter: tight lobe up close where ripples are resolved, broader (and dimmer) far away where
    // the unresolved ripples would statistically scatter the highlight into a glitter path.
    vec3 H = normalize(V + uSunDir);
    float shininess = mix(1200.0, 90.0, roughness);
    float spec = pow(max(dot(N, H), 0.0), shininess) * (shininess + 2.0) / 1200.0;
    reflection += uSunColor * spec * uSunIntensity * 2.8;

    // Absorption is slow through the first few metres so the colour stays a clear
    // teal over the screws instead of dropping straight to the deep dye.
    float absorb = 1.0 - exp(-max(depth, 0.0) / 8.0);
    vec3 body = mix(uShallowColor, uDeepColor, absorb);
    float ndl = max(dot(N, uSunDir), 0.0);
    body *= 0.75 + 0.5 * ndl * uSunColor.r;

    // Shore shallows show the bottom. That same ramp used to reach solid by a
    // couple of metres, which hid the rudder and screws in open water.
    float shoreAlpha = smoothstep(-0.15, 2.5, depth);
    float foamBand = (1.0 - smoothstep(0.0, 0.9, depth)) * smoothstep(-0.25, 0.05, depth);
    float foam = 0.7 * whitecap;
    if (foamBand > 0.001 && rippleFade > 0.001) {
      float foamNoise = texture2D(uDetailMap, vWorldPos.xz / 18.0).r;
      foam = foamBand * smoothstep(0.35, 0.75, foamNoise + 0.75 * vWorldPos.y) * rippleFade;
    }

    // V.y is the view against a flat surface, so ripple normals cannot flicker
    // the opening. Ease into the clearest view at 30 degrees below the horizon.
    float close = 1.0 - smoothstep(12.0, 64.0, dist);
    float overhead = smoothstep(0.08, 0.50, V.y);
    float window = close * overhead;
    // Tint what shows through. A deep-water body colour here would ink it back out.
    body = mix(body, mix(uShallowColor, body, 0.25) * 1.2, window);

    // Transmitted light catches the tops of the waves. Use the actual
    // signed height so troughs darken and the contrast dies away in a lull.
    body *= 1.0 + 2.4 * wave.z;
    body += max(wave.z, 0.0) * vec3(0.15, 0.42, 0.52);
    // Entrained air lightens the water between patches of breaking foam.
    body = mix(body, vec3(0.24, 0.65, 0.68), aeration);
    vec3 col = mix(body * uTint, reflection, F * mix(1.0, 0.65, window));
    col = mix(col, vec3(0.85, 0.88, 0.9) * uTint, foam);
    float solidAlpha = max(shoreAlpha, F * 0.9);
    float openAlpha = min(shoreAlpha, 0.42 + 0.9 * max(wave.z, 0.0) + F * 0.24);
    float alpha = mix(solidAlpha, openAlpha, window);
    alpha = max(alpha, max(foam, 0.84 * aeration));
    alpha *= smoothstep(-0.6, -0.2, depth); // fully hidden over land

    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

export function Water({ map, children }: { map: MapData; children: ReactNode }) {
  const controls = useThree(s => s.controls) as { target?: THREE.Vector3 } | null
  const wakes = useMemo(() => createWakeBatch(), [])
  const wakeMap = useMemo(() => createWakeMap(), [])
  useEffect(() => () => {
    wakeMap.dispose()
    wakes.uniforms.uWashMap.value.dispose()
  }, [wakeMap, wakes])
  const quality = useQuality()
  const preset = QUALITY_PRESETS[quality]

  const geometry = useMemo(() => waterGeometry(map.worldWidth, map.worldDepth, preset.waterSegments), [map, preset.waterSegments])
  const waves = useMemo(() => new Float32Array(4 * SURFACE_WAVES), [])

  const underwater = useVessel() === 'triton'
  const material = useMemo(() => {
    return new THREE.ShaderMaterial({
      defines: underwater ? { TRITON: 1 } : {},
      vertexShader,
      fragmentShader,
      fog: true,
      transparent: true,
      side: underwater ? THREE.DoubleSide : THREE.FrontSide,
      forceSinglePass: true,
      depthWrite: false,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        ...skyUniforms(),
        ...wakes.uniforms,
        uWakeMap: { value: wakeMap },
        uWorldToBubble: { value: new THREE.Matrix4() },
        uClipBubble: { value: false },
        uTint: { value: environment.tint },
        uSwellTime: { value: 0 },
        uDepthMap: { value: map.textures.waterDepth },
        uDetailMap: { value: map.textures.detail },
        uMapOrigin: { value: new THREE.Vector2(-map.worldWidth / 2, -map.worldDepth / 2) },
        uMapSize: { value: new THREE.Vector2(map.worldWidth, map.worldDepth) },
        uDepthOffset: { value: map.waterDepth.offset },
        uDepthRange: { value: map.waterDepth.range },
        uDeepColor: { value: environment.waterDeep },
        uShallowColor: { value: environment.waterShallow },
        uSunIntensity: { value: environment.sunIntensity },
        uPixelAngle: { value: 0.001 },
        uNormalMap: { value: map.textures.waterNormal },
        uRippleOffset: { value: new THREE.Vector2() },
        uRippleStrength: { value: RIPPLE_STRENGTH },
        uWaves: { value: waves },
      },
    })
  }, [map, waves, wakes, wakeMap, underwater])

  useFrame((state) => {
    const time = state.clock.elapsedTime
    material.uniforms.uSwellTime.value = time * SWELL_RATE
    material.uniforms.uRippleOffset.value.set(0.24 * Math.sin(time * 1.3), 0.2 * Math.cos(time * 1.7))
    const wind = getWind()
    writeSurfaceWaves(waves, wind, time)
    // Fine ripples stay visible even as the larger chop subsides.
    material.uniforms.uRippleStrength.value = RIPPLE_STRENGTH * Math.sqrt(wind.waveScale)
    const cam = state.camera as THREE.PerspectiveCamera
    const heightPx = state.size.height * state.viewport.dpr
    material.uniforms.uPixelAngle.value = (cam.fov * Math.PI) / 180 / heightPx
  })

  return (
    <FleetWakes value={wakes.fleet}>
      <mesh
        geometry={geometry} material={material} position={[0, map.waterLevel, 0]}
        frustumCulled={false} renderOrder={10}
        onBeforeRender={(_, __, camera) => {
          wakes.update(camera.position, controls?.target, material.uniforms.uPixelAngle.value)
          if (!underwater) return
          const cabin = chaseBody()?.cabin
          const clip = cabin && cabin.depth < 2
          material.uniforms.uClipBubble.value = !!clip
          if (clip) material.uniforms.uWorldToBubble.value.multiplyMatrices(cabin.matrix, bubble).invert()
        }}
      />
      {children}
    </FleetWakes>
  )
}
