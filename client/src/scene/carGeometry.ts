import * as THREE from 'three'

// A fastback, a taller estate and a hatchback. All face +Z.
const cars = [
  { paint: 0xe34238, height: 1.36, rearGlass: -1.56, roofBack: -0.78, roofFront: 0.24 },
  { paint: 0xf4f5ef, height: 1.55, rearGlass: -1.79, roofBack: -1.48, roofFront: 0.47 },
  { paint: 0x337dcb, height: 1.45, rearGlass: -1.74, roofBack: -1.18, roofFront: 0.35 },
]

/** Both the geometry and the camera guard use these offsets and dimensions. */
export const carHalfWidth = 0.9
export const carHalfLength = 2.025

function layout(file: boolean) {
  return cars.map((car, i) => ({
    ...car,
    x: file ? 0 : (i - 1) * 2.35,
    z: 0.15 + (file ? (i - 1) * 5.05 : 0),
  }))
}

const onDeck = layout(true)
const onDock = layout(false)

export function carLayout(file: boolean) {
  return file ? onDeck : onDock
}

type Point = [number, number, number]
type Tile = [number, number, number, number]

// Pixel bounds in cars.svg, inset to keep neighbouring details off the seams.
const paintTile: Tile = [200, 164, 200, 164]
const bonnet: Tile = [148, 156, 252, 171]
const shadow: Tile = [148, 175, 254, 188]
const bumper: Tile = [148, 192, 252, 205]
const headlights: Tile = [2, 2, 162, 38]
const tailLights: Tile = [2, 42, 162, 78]
const sideGlass: Tile = [2, 90, 254, 150]
const windscreen: Tile = [2, 154, 142, 206]
const doors: Tile = [2, 210, 254, 254]
const white = 0xffffff
const rubber = 0x20242b

/** One indexed, opaque mesh for all three parked cars. No separate wheel or trim draws. */
export function buildCarGeometry(file: boolean) {
  const positions: number[] = []
  const colors: number[] = []
  const uv: number[] = []
  const indices: number[] = []
  const tint = new THREE.Color()

  for (const car of carLayout(file)) {
    const { paint, height, rearGlass, roofBack, roofFront } = car
    const vertex = ([x, y, z]: Point, color: number, u: number, v: number) => {
      positions.push(x + car.x, y, z + car.z)
      tint.setHex(color).toArray(colors, colors.length)
      uv.push(u / 256, 1 - v / 256)
      return positions.length / 3 - 1
    }

    function triangle(a: number, b: number, c: number, side: number) {
      if (side > 0) indices.push(a, b, c)
      else indices.push(a, c, b)
    }

    // The left and right sides share the same panels with opposite winding.
    function panel(a: Point, b: Point, c: Point, d: Point | null, color: number, tile = paintTile, side = 1) {
      const [u, v, right, bottom] = tile
      const i = vertex(a, color, u, bottom)
      vertex(b, color, right, bottom)
      // Project the side glazing along Z so the pillars stay straight on a tapered roof.
      const glassU = (z: number) => u + (right - u) * (z - a[2]) / (b[2] - a[2])
      vertex(c, color, tile === sideGlass ? glassU(c[2]) : right, v)
      triangle(i, i + 1, i + 2, side)
      if (d) {
        vertex(d, color, tile === sideGlass ? glassU(d[2]) : u, v)
        triangle(i, i + 2, i + 3, side)
      }
    }

    // Front and rear fascias, sloping bonnet, boot and glass.
    for (const end of [1, -1]) {
      const front = end > 0
      const edge = front ? 0.74 : 0.86
      const z = end * carHalfLength
      const belt = front ? 0.88 : 0.94
      const base = front ? 1.03 : rearGlass
      const top = front ? roofFront : roofBack
      const fascia = (x: number, y: number): Point => [x, y, z - end * 0.1 * (edge - y) / (edge - 0.18)]
      const strip = (lo: number, hi: number, color: number, tile = paintTile) =>
        panel(fascia(-0.71, lo), fascia(0.71, lo), fascia(0.71, hi), fascia(-0.71, hi), color, tile, end)
      strip(0.18, edge - 0.39, paint, bumper)
      strip(edge - 0.39, edge - 0.07, white, front ? headlights : tailLights)
      strip(edge - 0.07, edge, paint)
      panel([-0.71, edge, z], [0.71, edge, z], [0.77, belt, base], [-0.77, belt, base], paint, bonnet, end)
      panel([-0.77, belt, base], [0.77, belt, base], [0.65, height, top], [-0.65, height, top], white, windscreen, end)
    }
    panel([-0.65, height, roofFront], [0.65, height, roofFront], [0.65, height, roofBack], [-0.65, height, roofBack], paint, bonnet)
    panel([-0.82, 0.18, -1.83], [0.82, 0.18, -1.83], [0.82, 0.18, 1.83], [-0.82, 0.18, 1.83], rubber)

    // A contact patch under the chassis keeps the tyres grounded without a shadow pass.
    const surface = file ? 0xc4c7cb : 0xb79c7e
    panel([-0.89, 0.005, 1.8], [0.89, 0.005, 1.8], [0.89, 0.005, -1.8], [-0.89, 0.005, -1.8], surface, shadow)

    for (const side of [-1, 1]) {
      const p = (x: number, y: number, z: number): Point => [side * x, y, z]
      const sillF = p(0.82, 0.18, 1.83)
      const sillR = p(0.82, 0.18, -1.83)
      const wingF = p(0.87, 0.79, 1.83)
      const wingR = p(0.87, 0.88, -1.83)
      const nose = p(0.71, 0.74, carHalfLength)
      const tail = p(0.71, 0.86, -carHalfLength)
      const pillarF = p(0.77, 0.88, 1.03)
      const pillarR = p(0.77, 0.94, rearGlass)
      const roofF = p(0.65, height, roofFront)
      const roofR = p(0.65, height, roofBack)
      const windowF = p(0.67, height - 0.055, roofFront - 0.06)
      const windowR = p(0.67, height - 0.055, roofBack + 0.09)
      const glassF = p(0.77, 0.88, 0.86)
      const glassR = p(0.77, 0.94, rearGlass + 0.22)
      panel(sillF, sillR, wingR, wingF, paint, doors, side)
      panel(p(0.71, 0.18, carHalfLength - 0.1), sillF, wingF, nose, paint, paintTile, side)
      panel(sillR, p(0.71, 0.18, -carHalfLength + 0.1), tail, wingR, paint, paintTile, side)
      panel(nose, wingF, pillarF, null, paint, paintTile, side)
      panel(wingF, wingR, pillarR, pillarF, paint, paintTile, side)
      panel(wingR, tail, pillarR, null, paint, paintTile, side)
      panel(pillarF, glassF, windowF, roofF, paint, paintTile, side)
      panel(glassF, glassR, windowR, windowF, white, sideGlass, side)
      panel(glassR, pillarR, roofR, windowR, paint, paintTile, side)
      panel(windowF, windowR, roofR, roofF, paint, paintTile, side)

      // Only the outside wheel faces are visible. The hub and spokes share a tile.
      for (const axle of [-1.26, 1.26]) {
        const start = positions.length / 3
        const count = 10
        for (let i = 0; i < count; i++) {
          const angle = i * 2 * Math.PI / count
          const up = Math.sin(angle)
          const back = Math.cos(angle)
          const y = 0.32 * (Math.cos(Math.PI / count) + up)
          const z = axle - 0.32 * back
          vertex(p(carHalfWidth, y, z), white, 212 + 42 * back, 44 - 42 * up)
          vertex(p(carHalfWidth, y, z), rubber, paintTile[0], paintTile[1])
          vertex(p(0.69, y, z), rubber, paintTile[0], paintTile[1])
        }
        for (let i = 0; i < count; i++) {
          const a = start + 3 * i
          const b = start + 3 * ((i + 1) % count)
          triangle(b + 1, a + 1, a + 2, side)
          triangle(b + 1, a + 2, b + 2, side)
          if (i > 0 && i < count - 1) triangle(start, a, b, side)
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}
