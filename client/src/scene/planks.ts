import * as THREE from 'three'

/** One tile of the dock texture. Eight boards, staggered butt joints. */
export const PLANK_TEXTURE = { width: 256, height: 64, planks: 8 }

/**
 * Metres one tile covers. `across` runs along a board, `along` runs across
 * the joints, so every dock keeps the same board width whatever its length.
 */
export const PLANK_TILE = { across: 2.4, along: 1.76 }

/**
 * Grey values for the plank tile. The material multiplies this by the wood
 * colour, so the tile stays a brightness mask: seams and butt joints dark,
 * neighbouring boards a little apart so the stripes survive minification.
 */
export function paintPlanks(data: Uint8ClampedArray, width: number, height: number) {
  const plankHeight = height / PLANK_TEXTURE.planks
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / plankHeight)
    const inPlank = y - row * plankHeight
    const tone = 0.84 + ((row * 5) % 7) * 0.025
    const shift = (row % 2) * (width >> 1)
    for (let x = 0; x < width; x++) {
      const alongBoard = (x + shift) % width
      const grain = Math.sin((x + row * 13) * 0.17) * 0.035 + Math.sin(x * 0.83 + y * 0.4) * 0.015
      let v = tone + grain
      if (inPlank === 0) v *= 0.42
      else if (inPlank === 1) v *= 0.78
      if (alongBoard < 2) v *= 0.5
      const byte = Math.max(0, Math.min(255, Math.round(v * 255)))
      const i = (y * width + x) * 4
      data[i] = byte
      data[i + 1] = byte
      data[i + 2] = byte
      data[i + 3] = 255
    }
  }
}

/** 256×64 repeat. Mipmaps keep the joints from glittering once the dock is small on screen. */
export function makePlankTexture() {
  const { width, height } = PLANK_TEXTURE
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('dock plank texture unavailable')
  const image = ctx.createImageData(width, height)
  paintPlanks(image.data, width, height)
  ctx.putImageData(image, 0, 0)
  const texture = new THREE.CanvasTexture(canvas)
  // A brightness mask. sRGB decoding would crush the seams.
  texture.colorSpace = THREE.NoColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 1
  texture.needsUpdate = true
  return texture
}

const PLANK_ANCHOR = '#include <uv_vertex>'

/**
 * Board size in metres, taken from the instance scale, so a long quay and a
 * short finger share one tile. A handful of vertex arithmetic; the fragment
 * shader stays the stock Lambert map sample.
 */
export function plankVertexShader(source: string) {
  const across = (1 / PLANK_TILE.across).toFixed(6)
  const along = (1 / PLANK_TILE.along).toFixed(6)
  const glsl = `${PLANK_ANCHOR}
#if defined( USE_MAP ) && defined( USE_INSTANCING )
	vec3 dockSpan = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
	vec3 dockMetres = position * dockSpan;
	vec3 dockN = abs(normal);
	vec2 dockPlank = dockN.y > 0.5 ? dockMetres.zx : (dockN.x > 0.5 ? dockMetres.zy : dockMetres.xy);
	vMapUv = dockPlank * vec2(${across}, ${along});
#endif`
  if (!source.includes(PLANK_ANCHOR)) throw new Error('dock plank shader anchor missing')
  return source.replace(PLANK_ANCHOR, glsl)
}
