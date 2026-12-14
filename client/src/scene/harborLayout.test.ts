import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { MapData } from '../map/mapData'
import { CHART_MPP, dockBoxes, dockPiles, houseSeat, townBuildings, type DockBox } from './harborLayout'

const chart = { width: 1024, height: 768, metersPerPixel: CHART_MPP } as MapData

function overlapMetres(a: DockBox, b: DockBox) {
  const axisOf = (box: DockBox) => {
    const c = Math.cos(box.rotationY)
    const s = Math.sin(box.rotationY)
    return [[c, -s], [s, c]] as const
  }
  const poly = (box: DockBox) => {
    const c = Math.cos(box.rotationY)
    const s = Math.sin(box.rotationY)
    const hx = box.length / 2
    const hz = box.thickness / 2
    return [[hx, hz], [hx, -hz], [-hx, hz], [-hx, -hz]].map(([lx, lz]) => [box.x + lx * c + lz * s, box.z - lx * s + lz * c])
  }
  const pa = poly(a)
  const pb = poly(b)
  let minOverlap = Infinity
  for (const [ax, az] of [...axisOf(a), ...axisOf(b)]) {
    const project = (pts: number[][]) => {
      let min = Infinity
      let max = -Infinity
      for (const [x, z] of pts) {
        const t = x * ax + z * az
        if (t < min) min = t
        if (t > max) max = t
      }
      return [min, max]
    }
    const [a0, a1] = project(pa)
    const [b0, b1] = project(pb)
    const ov = Math.min(a1, b1) - Math.max(a0, b0)
    if (ov <= 0.02) return 0
    if (ov < minOverlap) minOverlap = ov
  }
  return minOverlap
}

describe('dock seams', () => {
  const boxes = dockBoxes(chart)

  it('keeps fingers behind the deck they cross, and splits crossing moles', () => {
    expect(boxes.filter((box) => box.kind === 'finger').every((box) => box.seam === 1)).toBe(true)
    expect(boxes.filter((box) => box.kind === 'deck').every((box) => box.seam === 0)).toBe(true)
    let crossings = 0
    let moleJoins = 0
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        if (Math.abs(a.y + a.height - (b.y + b.height)) > 0.05) continue
        if (overlapMetres(a, b) <= 0.05) continue
        const kinds = [a.kind, b.kind].sort().join('/')
        if (kinds === 'deck/finger') {
          crossings++
          const finger = a.kind === 'finger' ? a : b
          const deck = a.kind === 'deck' ? a : b
          expect(finger.seam).toBeGreaterThan(deck.seam)
        }
        if (kinds === 'mole/mole') {
          moleJoins++
          expect(a.seam).not.toBe(b.seam)
        }
      }
    }
    expect(crossings).toBeGreaterThan(10)
    expect(moleJoins).toBeGreaterThan(0)
  })
})

describe('dock piles', () => {
  const boxes = dockBoxes(chart)
  const piles = dockPiles(boxes)
  const wood = boxes.filter((box) => box.kind !== 'mole')

  function inside(box: DockBox, x: number, z: number, radius: number) {
    const dx = x - box.x
    const dz = z - box.z
    const c = Math.cos(box.rotationY)
    const s = Math.sin(box.rotationY)
    const lx = dx * c - dz * s
    const lz = dx * s + dz * c
    return Math.abs(lx) + radius <= box.length / 2 + 0.02 && Math.abs(lz) + radius <= box.thickness / 2 + 0.02
  }

  it('omits only the ramp-facing row on the ferry quays and their extensions in both harbours', () => {
    const full: DockBox[] = boxes.map((box) => ({ ...box, ferryTerminal: undefined }))
    const expected = dockPiles(full).filter(({ dock, x, z }) => {
      const terminal = boxes[full.indexOf(dock)].ferryTerminal
      if (!terminal || dock.kind !== 'deck') return true
      // The remaining posts must be on the shore side of the quay centre.
      return (x - dock.x) * terminal.ax + (z - dock.z) * terminal.ay < 0
    })
    expect(piles.map(({ x, z }) => [x, z])).toEqual(expected.map(({ x, z }) => [x, z]))
  })

  it('stays on the deck, clear of the slip, and small enough to instance once', () => {
    expect(piles.length).toBeGreaterThan(80)
    // Six-sided cylinder, caps included: 24 triangles. One draw for the lot.
    expect(piles.length * 24).toBeLessThan(22_000)
    for (const pile of piles) {
      expect(wood.some((box) => inside(box, pile.x, pile.z, pile.radius))).toBe(true)
      expect(pile.y).toBeGreaterThan(0.7)
      expect(pile.y).toBeLessThan(0.95)
      expect(pile.y + pile.height).toBeGreaterThan(1.9)
      expect(pile.y + pile.height).toBeLessThan(2.7)
      expect(pile.radius).toBeGreaterThan(0.3)
      expect(pile.radius).toBeLessThan(0.46)
    }
  })

  it('leaves a gap between posts so they do not z-fight', () => {
    const cell = 2
    const grid = new Map<string, typeof piles>()
    for (const pile of piles) {
      const key = `${Math.floor(pile.x / cell)},${Math.floor(pile.z / cell)}`
      const bucket = grid.get(key)
      if (bucket) bucket.push(pile)
      else grid.set(key, [pile])
    }
    for (const pile of piles) {
      const cx = Math.floor(pile.x / cell)
      const cz = Math.floor(pile.z / cell)
      for (let ix = cx - 1; ix <= cx + 1; ix++) {
        for (let iz = cz - 1; iz <= cz + 1; iz++) {
          for (const other of grid.get(`${ix},${iz}`) ?? []) {
            if (other === pile) continue
            const dx = other.x - pile.x
            const dz = other.z - pile.z
            expect(dx * dx + dz * dz).toBeGreaterThan(1.1 * 1.1)
          }
        }
      }
    }
  })
})

describe('houseSeat', () => {
  it('brings the base down to the low corner and starts the plaster above the crest', () => {
    const seat = houseSeat(10, 16, 5)
    expect(seat.ground).toBeLessThan(10)
    expect(seat.ground + seat.stone).toBeGreaterThan(16)
    expect(seat.eave).toBeCloseTo(seat.ground + seat.stone + 5)
  })

  it('still shows a stone course on flat ground', () => {
    const seat = houseSeat(4, 4, 4.5)
    expect(seat.stone).toBeGreaterThan(0.6)
    expect(seat.ground).toBeLessThan(4)
    expect(seat.ground + seat.stone).toBeGreaterThan(4)
  })

  it('stops a shoreline foundation at the water', () => {
    const seat = houseSeat(-8, 6, 5)
    expect(seat.ground).toBeGreaterThan(-1)
    expect(seat.ground + seat.stone).toBeGreaterThan(6)
  })
})

describe('townBuildings on a slope', () => {
  it('seats each cottage below its centre and turns the long wall across the hill', () => {
    const slope = {
      width: chart.width,
      height: chart.height,
      metersPerPixel: chart.metersPerPixel,
      isLand: () => true,
      heightAt: (x: number) => 30 + x * 0.3,
    } as unknown as MapData
    const houses = townBuildings(slope)
    expect(houses.length).toBeGreaterThan(10)
    for (const house of houses) {
      const center = slope.heightAt(house.x, house.z)
      expect(house.ground).toBeLessThan(center)
      expect(house.ground + house.stone).toBeGreaterThan(center)
      // Local +X follows the contour. On this hill the contour is north-south.
      const alongX = Math.abs(Math.cos(house.rotationY))
      expect(alongX).toBeLessThan(0.2)
    }
  })
})

function decodeHeightmap(path: string) {
  const data = readFileSync(path)
  let pos = 8
  let width = 0
  let height = 0
  const idat: Buffer[] = []
  while (pos < data.length) {
    const len = data.readUInt32BE(pos)
    const type = data.toString('ascii', pos + 4, pos + 8)
    const chunk = data.subarray(pos + 8, pos + 8 + len)
    pos += 12 + len
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0)
      height = chunk.readUInt32BE(4)
    } else if (type === 'IDAT') idat.push(chunk)
  }
  const raw = inflateSync(Buffer.concat(idat))
  const bpp = 3
  const stride = width * bpp
  const pixels = Buffer.alloc(height * stride)
  let i = 0
  const prev = Buffer.alloc(stride)
  const row = Buffer.alloc(stride)
  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c
    const pa = Math.abs(p - a)
    const pb = Math.abs(p - b)
    const pc = Math.abs(p - c)
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
  }
  for (let y = 0; y < height; y++) {
    const filter = raw[i++]
    raw.copy(row, 0, i, i + stride)
    i += stride
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? row[x - bpp] : 0
      const up = prev[x]
      const ul = x >= bpp ? prev[x - bpp] : 0
      if (filter === 1) row[x] = (row[x] + left) & 255
      else if (filter === 2) row[x] = (row[x] + up) & 255
      else if (filter === 3) row[x] = (row[x] + ((left + up) >> 1)) & 255
      else if (filter === 4) row[x] = (row[x] + paeth(left, up, ul)) & 255
    }
    row.copy(pixels, y * stride)
    row.copy(prev)
  }
  const heights = new Float32Array(width * height)
  const classes = new Uint8Array(width * height)
  for (let n = 0; n < heights.length; n++) {
    const v = (pixels[n * 3] << 8) | pixels[n * 3 + 1]
    heights[n] = -64 + (v / 65535) * 464
    classes[n] = pixels[n * 3 + 2]
  }
  return { width, height, heights, classes }
}

describe('harbourside houses on the chart', () => {
  it('sits on the hillside and stays off the pontoons', () => {
    const image = decodeHeightmap(fileURLToPath(new URL('../../public/map/heightmap.png', import.meta.url)))
    const map = {
      width: image.width,
      height: image.height,
      metersPerPixel: CHART_MPP,
      heightAt(x: number, z: number) {
        const px = x / CHART_MPP + image.width / 2
        const py = z / CHART_MPP + image.height / 2
        const fx = Math.min(Math.max(px - 0.5, 0), image.width - 1.001)
        const fy = Math.min(Math.max(py - 0.5, 0), image.height - 1.001)
        const x0 = Math.floor(fx)
        const y0 = Math.floor(fy)
        const tx = fx - x0
        const ty = fy - y0
        const i = y0 * image.width + x0
        const h = image.heights
        const a = h[i]
        const b = h[i + 1]
        const c = h[i + image.width]
        const d = h[i + image.width + 1]
        return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
      },
      isLand(x: number, z: number) {
        const px = Math.min(Math.max(Math.floor(x / CHART_MPP + image.width / 2), 0), image.width - 1)
        const py = Math.min(Math.max(Math.floor(z / CHART_MPP + image.height / 2), 0), image.height - 1)
        return image.classes[py * image.width + px] === 255
      },
    } as unknown as MapData
    const houses = townBuildings(map)
    expect(houses.length).toBeGreaterThan(20)
    const stones = houses.map((house) => house.stone).sort((a, b) => a - b)
    expect(stones[0]).toBeGreaterThan(0.6)
    expect(stones[Math.floor(stones.length / 2)]).toBeLessThan(4.2)
    expect(stones[stones.length - 1]).toBeLessThan(7)
    const docks = dockBoxes(map)
    for (const house of houses) {
      const c = Math.cos(house.rotationY)
      const s = Math.sin(house.rotationY)
      const hx = house.w / 2 + 0.2
      const hz = house.d / 2 + 0.2
      for (const dock of docks) {
        if (house.ground > dock.y + dock.height || house.ground + house.stone + house.h < dock.y) continue
        const dx = house.x - dock.x
        const dz = house.z - dock.z
        const lx = dx * Math.cos(dock.rotationY) - dz * Math.sin(dock.rotationY)
        const lz = dx * Math.sin(dock.rotationY) + dz * Math.cos(dock.rotationY)
        const reachX = dock.length / 2 + Math.abs(hx * c) + Math.abs(hz * s)
        const reachZ = dock.thickness / 2 + Math.abs(hx * s) + Math.abs(hz * c)
        // Coarse reject. A real hit is checked by the house corners below.
        if (Math.abs(lx) > reachX || Math.abs(lz) > reachZ) continue
        for (const fx of [-hx, hx]) {
          for (const fz of [-hz, hz]) {
            const wx = house.x + fx * c + fz * s
            const wz = house.z - fx * s + fz * c
            const cx = (wx - dock.x) * Math.cos(dock.rotationY) - (wz - dock.z) * Math.sin(dock.rotationY)
            const cz = (wx - dock.x) * Math.sin(dock.rotationY) + (wz - dock.z) * Math.cos(dock.rotationY)
            expect(Math.abs(cx) > dock.length / 2 || Math.abs(cz) > dock.thickness / 2).toBe(true)
          }
        }
      }
    }
  })
})
