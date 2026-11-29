// Soft meadow cover for the 3D terrain, with shrub-sized green clumps.
// landcolor.jpg stays the nav chart. Beside the boat that chart is only about
// 8 m per pixel, so tree crowns and roads become hard blocks. This file blurs
// the land and paints the same darker and lighter green thickets the shader
// used to draw per pixel. The clumps live in this 1024×768 map so the tablet
// does not spend fill rate on them.

import sharp from 'sharp'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const BLUR_RADIUS = 9
const BLUR_PASSES = 3
const SHORE_PX = 7

export async function writeTerrainColor(dir) {
  const colorImg = await sharp(resolve(dir, 'landcolor.jpg')).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const heightImg = await sharp(resolve(dir, 'heightmap.png')).raw().toBuffer({ resolveWithObject: true })
  const W = colorImg.info.width
  const H = colorImg.info.height
  const N = W * H
  if (heightImg.info.width !== W || heightImg.info.height !== H) {
    throw new Error(`heightmap ${heightImg.info.width}x${heightImg.info.height} does not match land color ${W}x${H}`)
  }
  const src = colorImg.data
  const height = heightImg.data
  const hc = heightImg.info.channels
  const land = new Uint8Array(N)
  for (let i = 0; i < N; i++) land[i] = height[i * hc + 2] === 255 ? 1 : 0

  let rgb = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) {
    rgb[i * 3] = src[i * 3]
    rgb[i * 3 + 1] = src[i * 3 + 1]
    rgb[i * 3 + 2] = src[i * 3 + 2]
  }
  for (let pass = 0; pass < BLUR_PASSES; pass++) rgb = boxBlur(rgb, land, W, H, BLUR_RADIUS)

  const map = JSON.parse(readFileSync(resolve(dir, 'mapdata.json'), 'utf8'))
  const mpp = map.metersPerPixel
  const hMin = map.height.min
  const hSpan = map.height.max - hMin
  const dist = distToWater(land, W, H)
  const out = Buffer.from(src)
  let lumaSum = 0
  let lumaSq = 0
  let landCount = 0
  for (let i = 0; i < N; i++) {
    if (!land[i]) continue
    let [r, g, b] = meadow(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])
    const x = i % W
    const y = (i - x) / W
    const hv = (height[i * hc] << 8) | height[i * hc + 1]
    const metres = hMin + (hv / 65535) * hSpan
    const inland = smoothstep(0.3, 2.0, metres)
    ;[r, g, b] = shrubs(r, g, b, (x - W / 2) * mpp, (y - H / 2) * mpp, inland)
    const d = dist[i]
    // Ease into the sandy shallows so the mask edge is not a hard green cut.
    if (d < SHORE_PX) {
      const k = (1 - d / SHORE_PX) ** 1.8 * 0.42
      r = r * (1 - k) + 136 * k
      g = g * (1 - k) + 138 * k
      b = b * (1 - k) + 84 * k
    }
    out[i * 3] = clamp8(r)
    out[i * 3 + 1] = clamp8(g)
    out[i * 3 + 2] = clamp8(b)
    const luma = 0.299 * r + 0.587 * g + 0.114 * b
    lumaSum += luma
    lumaSq += luma * luma
    landCount++
  }

  const mean = lumaSum / landCount
  const variance = lumaSq / landCount - mean * mean
  console.log(`terrain color: land luma ${mean.toFixed(1)} ± ${Math.sqrt(Math.max(0, variance)).toFixed(1)} over ${landCount} px`)

  await sharp(out, { raw: { width: W, height: H, channels: 3 } })
    .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
    .toFile(resolve(dir, 'terraincolor.jpg'))
}

/**
 * Deep grass to a sunlit lawn. The ramp stays inside green so clearings do not
 * turn yellow and woods do not turn black.
 */
function meadow(r, g, b) {
  const luma = 0.299 * r + 0.587 * g + 0.114 * b
  const flat = 112 + (luma - 112) * 0.45
  const t = Math.min(1, Math.max(0, (flat - 55) / 120))
  const R = 64 + (136 - 64) * t
  const G = 114 + (176 - 114) * t
  const B = 48 + (80 - 48) * t
  return [R * 0.9 + r * 0.1, G * 0.92 + g * 0.08, B * 0.94 + b * 0.06]
}

function clamp8(v) {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v)
}

function smoothstep(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

function fract(v) {
  return v - Math.floor(v)
}

/** Same hash the terrain shader used, so the baked clumps match that picture. */
function hash21(px, py) {
  let qx = fract(px * 0.1031)
  let qy = fract(py * 0.1031)
  let qz = fract(px * 0.1031)
  const dot = qx * (qy + 33.33) + qy * (qz + 33.33) + qz * (qx + 33.33)
  qx += dot
  qy += dot
  qz += dot
  return fract((qx + qy) * qz)
}

function vnoise(x, y) {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const fx = fract(x)
  const fy = fract(y)
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const a = hash21(x0, y0)
  const b = hash21(x0 + 1, y0)
  const c = hash21(x0, y0 + 1)
  const d = hash21(x0 + 1, y0 + 1)
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy
}

function shaderFbm(x, y) {
  return vnoise(x, y) * 0.55 + vnoise(x * 2.05, y * 2.05) * 0.3 + vnoise(x * 4.1, y * 4.1) * 0.15
}

function toLinear(c) {
  const s = c / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

function fromLinear(c) {
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
  return clamp8(s * 255)
}

/**
 * The thicket mix that used to run in the fragment shader. Linear multipliers,
 * same thresholds, so the hills keep that green without the per-pixel cost.
 */
function shrubs(r, g, b, wx, wz, inland) {
  const masses = shaderFbm(wx / 42, wz / 42)
  const bushes = shaderFbm(wx / 15 + 8, wz / 15 + 8)
  const thicket = smoothstep(0.44, 0.6, masses)
  const crown = smoothstep(0.56, 0.74, masses)
  const bush = smoothstep(0.46, 0.64, bushes)
  const deep = [0.36, 0.55, 0.3]
  const sun = [0.78, 1.16, 0.52]
  let lr = toLinear(r)
  let lg = toLinear(g)
  let lb = toLinear(b)
  const apply = (k, tint) => {
    lr = lr * (1 - k) + lr * tint[0] * k
    lg = lg * (1 - k) + lg * tint[1] * k
    lb = lb * (1 - k) + lb * tint[2] * k
  }
  apply(thicket * 0.9 * inland, deep)
  apply(crown * (1 - thicket) * 0.65 * inland, sun)
  apply(bush * thicket * 0.55 * inland, [
    deep[0] * 0.45 + sun[0] * 0.55,
    deep[1] * 0.45 + sun[1] * 0.55,
    deep[2] * 0.45 + sun[2] * 0.55,
  ])
  return [fromLinear(lr), fromLinear(lg), fromLinear(lb)]
}

/** Separable box blur that skips water, so the lakebed does not tint the shore. */
function boxBlur(rgb, land, W, H, radius) {
  const tmp = new Float32Array(rgb.length)
  const out = new Float32Array(rgb.length)
  for (let y = 0; y < H; y++) {
    const row = y * W
    for (let x = 0; x < W; x++) {
      const i = row + x
      if (!land[i]) continue
      let r = 0, g = 0, b = 0, n = 0
      const x0 = x - radius < 0 ? 0 : x - radius
      const x1 = x + radius >= W ? W - 1 : x + radius
      for (let xx = x0; xx <= x1; xx++) {
        const j = row + xx
        if (!land[j]) continue
        r += rgb[j * 3]
        g += rgb[j * 3 + 1]
        b += rgb[j * 3 + 2]
        n++
      }
      tmp[i * 3] = r / n
      tmp[i * 3 + 1] = g / n
      tmp[i * 3 + 2] = b / n
    }
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) {
      const i = y * W + x
      if (!land[i]) continue
      let r = 0, g = 0, b = 0, n = 0
      const y0 = y - radius < 0 ? 0 : y - radius
      const y1 = y + radius >= H ? H - 1 : y + radius
      for (let yy = y0; yy <= y1; yy++) {
        const j = yy * W + x
        if (!land[j]) continue
        r += tmp[j * 3]
        g += tmp[j * 3 + 1]
        b += tmp[j * 3 + 2]
        n++
      }
      out[i * 3] = r / n
      out[i * 3 + 1] = g / n
      out[i * 3 + 2] = b / n
    }
  }
  return out
}

function distToWater(land, W, H) {
  const N = W * H
  const dist = new Float32Array(N)
  const queue = new Int32Array(N)
  let head = 0
  let tail = 0
  for (let i = 0; i < N; i++) {
    if (land[i]) {
      dist[i] = 1e9
    } else {
      dist[i] = 0
      queue[tail++] = i
    }
  }
  while (head < tail) {
    const i = queue[head++]
    const d = dist[i]
    if (d >= SHORE_PX) continue
    const x = i % W
    const y = (i - x) / W
    const next = d + 1
    if (x > 0) visit(i - 1)
    if (x + 1 < W) visit(i + 1)
    if (y > 0) visit(i - W)
    if (y + 1 < H) visit(i + W)
    function visit(j) {
      if (next < dist[j]) {
        dist[j] = next
        queue[tail++] = j
      }
    }
  }
  return dist
}

const invoked = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.dirname, 'terrainColor.mjs')
if (invoked) {
  await writeTerrainColor(resolve(import.meta.dirname, '../../client/public/map'))
}
