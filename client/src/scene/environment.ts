import * as THREE from 'three'

// Linear colours. Keep the original afternoon palette in full daylight.
const day = {
  skyZenith: new THREE.Color(0.055, 0.19, 0.52),
  skyHorizon: new THREE.Color(0.55, 0.68, 0.82),
  hemiSky: new THREE.Color(0.24, 0.31, 0.45),
  hemiGround: new THREE.Color(0.24, 0.26, 0.22),
  fogColor: new THREE.Color(0.58, 0.69, 0.8),
  tint: new THREE.Color(1, 1, 1),
}

const dawn = {
  skyZenith: new THREE.Color(0.05, 0.095, 0.26),
  skyHorizon: new THREE.Color(0.79, 0.4, 0.4),
  hemiSky: new THREE.Color(0.2, 0.2, 0.32),
  hemiGround: new THREE.Color(0.16, 0.13, 0.16),
  fogColor: new THREE.Color(0.53, 0.32, 0.38),
  tint: new THREE.Color(0.59, 0.39, 0.45),
}

const dusk = {
  skyZenith: new THREE.Color(0.035, 0.055, 0.18),
  skyHorizon: new THREE.Color(0.85, 0.31, 0.16),
  hemiSky: new THREE.Color(0.19, 0.14, 0.2),
  hemiGround: new THREE.Color(0.16, 0.095, 0.085),
  fogColor: new THREE.Color(0.55, 0.24, 0.17),
  tint: new THREE.Color(0.63, 0.29, 0.22),
}

const night = {
  skyZenith: new THREE.Color(0.002, 0.005, 0.022),
  skyHorizon: new THREE.Color(0.027, 0.055, 0.11),
  // Enough bounce to see the deck, docks and submerged rudder by moonlight.
  hemiSky: new THREE.Color(0.07, 0.105, 0.19),
  hemiGround: new THREE.Color(0.06, 0.085, 0.14),
  fogColor: new THREE.Color(0.024, 0.047, 0.095),
  tint: new THREE.Color(0.032, 0.064, 0.135),
}

const CLEAR_HAZE = 0.000095
const paletteKeys = Object.keys(day) as (keyof typeof day)[]
const sunlight = new THREE.Color(1, 0.93, 0.82)
const lowSun = new THREE.Color(1, 0.38, 0.12)
const moonlight = new THREE.Color(0.065, 0.12, 0.24)
const whiteCloth = new THREE.Color(0.55, 0.52, 0.46)
const redCloth = new THREE.Color(0.2, 0.045, 0.035)

/** Mutate these objects in place so every shader sees the same light each frame. */
export const environment = {
  sunDirection: new THREE.Vector3(),
  sunColor: sunlight.clone(),
  sunIntensity: 1.7,
  lampIntensity: 0,
  sailFill: whiteCloth.clone(),
  spinFill: redCloth.clone(),
  skyZenith: day.skyZenith.clone(),
  skyHorizon: day.skyHorizon.clone(),
  hemiSky: day.hemiSky.clone(),
  hemiGround: day.hemiGround.clone(),
  fogColor: day.fogColor.clone(),
  fogDensity: CLEAR_HAZE,
  fogAmount: 0,
  tint: day.tint.clone(),
  waterDeep: new THREE.Color(0.02, 0.09, 0.15),
  waterShallow: new THREE.Color(0.07, 0.36, 0.34),
}

export function updateEnvironment(minutes: number, fog = 0) {
  // +x east at 06:00, a tilted arc through the southern sky, -x west at 18:00.
  const angle = (minutes / 60 - 6) * Math.PI / 12
  const height = Math.sin(angle) * Math.SQRT1_2
  const { sunDirection, sunColor } = environment
  sunDirection.set(Math.cos(angle), height, height)

  environment.lampIntensity = 1 - THREE.MathUtils.smoothstep(height, -0.12, 0.03)

  const twilight = sunDirection.x > 0 ? dawn : dusk
  const twilightAmount = THREE.MathUtils.smoothstep(height, -0.27, 0)
  const daylight = THREE.MathUtils.smoothstep(height, 0, 0.4)
  for (const key of paletteKeys) {
    environment[key].lerpColors(night[key], twilight[key], twilightAmount).lerp(day[key], daylight)
  }

  // Exp2 fog removes 95% of contrast at about 2.4 km in light mist
  // and 170 m in a dense bank. Keep the original haze between spells.
  environment.fogAmount = fog
  environment.fogDensity = CLEAR_HAZE + 0.01 * fog * fog
  environment.skyHorizon.lerp(environment.fogColor, fog)
  environment.skyZenith.lerp(environment.fogColor, fog * 0.75)

  // Daylight passing through the cloth brightens the shaded tack. After
  // sunset, the same moon and sky that light the hull also light the sails.
  environment.sailFill.copy(whiteCloth).multiply(environment.tint).multiplyScalar(daylight)
  environment.spinFill.copy(redCloth).multiply(environment.tint).multiplyScalar(daylight)

  // Reuse the same light and reflection lobe for the opposite moon. Fade
  // completely through zero before switching direction below the horizon.
  if (height < -0.13) {
    sunDirection.negate()
    sunColor.copy(moonlight).multiplyScalar(THREE.MathUtils.smoothstep(-height, 0.13, 0.3))
  } else {
    sunColor.lerpColors(lowSun, sunlight, daylight)
      .multiplyScalar(THREE.MathUtils.smoothstep(height, -0.13, 0.06))
  }
  sunColor.multiplyScalar(1 - fog * 0.9)
}

/**
 * GLSL: analytic sky colour for a view direction. Used by the sky dome and sampled again by the water
 * shader for reflections, which is far cheaper than a reflection render target on old GPUs.
 * Requires uniforms: uSunDir, uSkyZenith, uSkyHorizon, uSunColor.
 */
export const skyGlsl = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSkyZenith;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSunColor;

  vec3 skyColor(vec3 dir, bool withSunDisc) {
    float t = clamp(dir.y, 0.0, 1.0);
    vec3 col = mix(uSkyHorizon, uSkyZenith, sqrt(t));
    float sunAmt = max(dot(dir, uSunDir), 0.0);
    float s2 = sunAmt * sunAmt;
    float s4 = s2 * s2;
    // broad warm glow around the sun, stronger near the horizon
    col += uSunColor * (s4 * s2) * 0.22 * (1.0 - 0.6 * t);
    // mie-ish forward scatter (sunAmt^64 via repeated squaring)
    float s8 = s4 * s4;
    float s16 = s8 * s8;
    float s32 = s16 * s16;
    col += uSunColor * (s32 * s32) * 0.5;
    if (withSunDisc) {
      col += uSunColor * smoothstep(0.99955, 0.99975, sunAmt) * 12.0;
    }
    // below the horizon the dome fades to haze
    col = mix(col, uSkyHorizon * 0.9, smoothstep(0.0, 0.08, -dir.y));
    return col;
  }
`

export function skyUniforms() {
  return {
    uSunDir: { value: environment.sunDirection },
    uSkyZenith: { value: environment.skyZenith },
    uSkyHorizon: { value: environment.skyHorizon },
    uSunColor: { value: environment.sunColor },
  }
}
