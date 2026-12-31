import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { MapData, type MapTextures } from '../map/mapData'
import { MAX_SAILORS } from '../net/protocol'
import { spawnPose } from './spawn'
import { dockingTimer } from './boat/docking'
import { aft, launchClear } from './boat/cradle'
import { blocked, colliderWorld, solidsNear } from './boat/collision'
import { hullShape } from './boat/shapes'
import { FERRY_LOA } from './boat/vessel'
import { chooseYachtRun, diveSites, LAUNCH_RADIUS } from './yachtChallenge'
import { berthReachable, besidePackage, dockPoint } from './challenge'
import { QUALITY_PRESETS } from './quality'
import { buildTerrain, terrainMeshHeight } from './terrainGrid'
import { CHART_MPP, berthsFor, berthFits, inHarbor, linkspanBerths, pileBase, pileGeometry, chartToWorld, dockBoxes, dockPiles, houseSeat, townBuildings, type DockBox } from './harborLayout'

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
    let shoreJoins = 0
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
        if (kinds === 'deck/deck') {
          shoreJoins++
          expect(a.seam).not.toBe(b.seam)
        }
        if (kinds === 'mole/mole') {
          moleJoins++
          expect(a.seam).not.toBe(b.seam)
        }
      }
    }
    expect(shoreJoins).toBe(8) // Five marina walks and three yacht pier heads.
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

  it('omits only the ramp-facing row on the ferry quays and their extensions in all harbours', () => {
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
    const triangles = pileGeometry().drawRange.count / 3
    expect(piles.length * triangles).toBeLessThan(22_000)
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

describe('marinas on the shipped chart', () => {
  const image = decodeHeightmap(fileURLToPath(new URL('../../public/map/heightmap.png', import.meta.url)))
  const map = new MapData(
    JSON.parse(readFileSync(new URL('../../public/map/mapdata.json', import.meta.url), 'utf8')),
    image.heights, image.classes,
    JSON.parse(readFileSync(new URL('../../public/map/trees.json', import.meta.url), 'utf8')),
    {} as MapTextures,
  )

  it('connects every sail finger to a deck that reaches dry ground at every resolution', () => {
    const wood = dockBoxes(map).filter(d => d.kind !== 'mole' && !d.ferryTerminal && !d.yachtPier)
    const walks = wood.filter(d => d.kind === 'deck' && d.seam === 1)
    expect(walks).toHaveLength(5)
    for (const preset of Object.values(QUALITY_PRESETS)) {
      const grid = buildTerrain(map, ...preset.terrainSegments)
      for (const walk of walks) {
        const end = dockPoint(walk, walk.length / 2 - 3)
        expect(map.isLand(end.x, end.z)).toBe(true)
        expect(terrainMeshHeight(grid, end.x, end.z)).toBeGreaterThan(walk.y + walk.height)
      }
    }
    for (const finger of wood.filter(d => d.kind === 'finger')) {
      const deck = wood.find(d => d.kind === 'deck' && overlapMetres(d, finger) > 0)
      expect(deck && walks.some(walk => overlapMetres(walk, deck) > 0)).toBe(true)
    }
  })

  it('randomizes solo and room starts in connected water with room for every hull', () => {
    const preset = QUALITY_PRESETS.low
    const world = colliderWorld(map, preset.terrainSegments, preset.treeFraction)
    const slots = Array.from({ length: MAX_SAILORS }, (_, i) => i)
    const first = slots.map(slot => spawnPose(map, slot, [], () => 0)!)
    for (const slot of [undefined, ...slots]) {
      const a = spawnPose(map, slot, [], () => 0)!
      const b = spawnPose(map, slot, [], () => 0.999)!
      expect(a).not.toEqual(b)
      for (const pose of [a, b]) {
        expect(pose).toMatchObject({ speed: 0, sway: 0, yawRate: 0 })
        expect(map.isLand(pose.x, pose.z)).toBe(false)
        for (const kind of ['motor', 'sail', 'ferry', 'eclipse', 'triton'] as const) {
          expect(blocked(world, pose.x, pose.z, pose.yaw, 0, hullShape(kind))).toBe(false)
        }
        if (slot === undefined) continue
        for (const other of slots) {
          if (slot === other) continue
          expect(Math.hypot(pose.x - first[other].x, pose.z - first[other].z)).toBeGreaterThanOrEqual(200)
        }
      }
    }
    const alternate = spawnPose(map, 1, [first[1]], () => 0)!
    expect(Math.hypot(alternate.x - first[1].x, alternate.z - first[1].z)).toBeGreaterThanOrEqual(200)
  })

  it('draws sites across the whole lake from every yacht pier', () => {
    const sites = diveSites(map)
    expect(sites.length).toBeGreaterThan(1000)
    for (const pier of dockBoxes(map).filter(d => d.yachtPier === 'berth')) {
      const pool = sites.filter(p => Math.hypot(p.x - pier.x, p.z - pier.z) >= 400)
      const draws = Array.from({ length: 64 }, (_, i) => {
        const roll = (i + 0.5) / 64
        const rolls = [0, roll] // Treasure recovery, then the site.
        const run = chooseYachtRun(map, pier, () => rolls.shift()!)
        expect(run?.site).toEqual(pool[Math.floor(roll * pool.length)])
        return run!.site!
      })
      expect(draws.some(p => p.x < -2000)).toBe(true)
      expect(draws.some(p => p.x > 2000)).toBe(true)
      expect(draws.some(p => p.z < -1500)).toBe(true)
      expect(draws.some(p => p.z > 1500)).toBe(true)
    }
  })

  it.each(Object.keys(QUALITY_PRESETS) as (keyof typeof QUALITY_PRESETS)[])(
    'keeps every dive site deep and clear for Eclipse and Triton at %s quality', quality => {
      const preset = QUALITY_PRESETS[quality]
      const world = colliderWorld(map, preset.terrainSegments, preset.treeFraction, hullShape('triton'))
      const unsafe = diveSites(map).find(site => {
        const bed = terrainMeshHeight(world.terrain, site.x, site.z)
        if (bed >= -15 || blocked(world, site.x, site.z, 0, bed + 2)) return true
        for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
          for (const distance of [-LAUNCH_RADIUS, 0, LAUNCH_RADIUS]) {
            const pose = aft({ ...site, yaw }, distance)
            if (blocked(world, pose.x, pose.z, yaw, 0, hullShape('eclipse'))) return true
            if (!launchClear(world, aft(pose), [], 0)) return true
          }
        }
        return false
      })
      expect(unsafe).toBeUndefined()
    }, 20_000,
  )

  it('has a connected deep-water yacht pier outside each basin with room to moor and launch', () => {
    const docks = dockBoxes(map)
    const piers = docks.filter(d => d.yachtPier === 'berth')
    const slips = berthsFor('eclipse')
    expect(piers).toHaveLength(3)
    expect(slips).toHaveLength(3)
    for (const preset of Object.values(QUALITY_PRESETS)) {
      const world = colliderWorld(map, preset.terrainSegments, preset.treeFraction, hullShape('triton'))
      for (const [i, pier] of piers.entries()) {
        const walk = docks.find(d => d.yachtPier === 'access' && overlapMetres(pier, d) > 0)!
        expect(docks.some(d => d.kind === 'mole' && overlapMetres(walk, d) > 0)).toBe(true)
        const slip = slips[i]
        expect(berthFits(slip)).toBe(true)
        const { x, z } = chartToWorld(map, slip.px, slip.py)
        expect(inHarbor(map, x, z)).toBe(false)
        for (const yaw of [0, Math.PI]) {
          const pose = { x, z, yaw, yawRate: 0, speed: 0, sway: 0 }
          const tick = dockingTimer('eclipse')
          tick(0, docks, pose, false, false)
          expect(tick(4, docks, pose, false, false)).toEqual({ state: 'moored', dock: pier })
          expect(launchClear(world, aft(pose), [], 0)).toBe(true)
          for (let dx = 0; dx <= 100; dx += 10) {
            expect(blocked(world, x + dx * Math.sign(x - pier.x), z, yaw, 0, hullShape('eclipse'))).toBe(false)
          }
        }
      }
    }
  })

  it('runs the visible posts into the bed, blocks a dive through them and leaves gaps open', () => {
    const preset = QUALITY_PRESETS.low
    const world = colliderWorld(map, preset.terrainSegments, preset.treeFraction, hullShape('triton'))
    const docks = dockBoxes(map)
    const piles = dockPiles(docks)
    for (const pile of piles) {
      expect(pileBase(pile, world.terrain)).toBeLessThan(terrainMeshHeight(world.terrain, pile.x, pile.z))
    }
    for (const dock of docks.filter(d => d.yachtPier === 'berth')) {
      const p = piles.find(p => p.dock === dock)!
      expect(blocked(world, p.x, p.z, 0, -7)).toBe(true)
      expect(blocked(world, p.x, p.z + 8, 0, -7)).toBe(false)
      expect(solidsNear(world, p.x, p.z).discs.some(d => d.x === p.x && d.z === p.z && d.y0 < -7)).toBe(true)
    }
  })

  it('lands each ferry quay on shore', () => {
    const grid = buildTerrain(map, ...QUALITY_PRESETS.low.terrainSegments)
    for (const harbor of map.harbors.keys()) {
      const quays = dockBoxes(map).filter(d => d.kind === 'deck' && d.ferryTerminal?.harbor === harbor)
      const quay = quays.reduce((a, b) => a.length > b.length ? a : b)
      let highest = -Infinity
      for (let along = -quay.length / 2; along <= quay.length / 2; along += 2) {
        const point = dockPoint(quay, along)
        highest = Math.max(highest, terrainMeshHeight(grid, point.x, point.z))
      }
      expect(highest).toBeGreaterThan(quay.y + quay.height)
    }
  })

  it.each(['sail', 'motor', 'ferry'] as const)('lets the %s leave every slip through the rendered basin', (kind) => {
    const { terrainSegments, treeFraction } = QUALITY_PRESETS.low
    const world = colliderWorld(map, terrainSegments, treeFraction)
    const shape = hullShape(kind)
    for (const berth of berthsFor(kind)) {
      const origin = chartToWorld(map, berth.px, berth.py)
      const reach = berth.id === 'ferry-east-5' || berth.id === 'ferry-east-6' ? 105 : 55
      for (let distance = 0; distance <= reach; distance += 5) {
        const travel = berth.kind === 'ferry' ? -distance : distance
        const x = origin.x + travel * Math.sin(berth.yaw)
        const z = origin.z + travel * Math.cos(berth.yaw)
        expect(blocked(world, x, z, berth.yaw, 0, shape), `${berth.id} at ${distance} m`).toBe(false)
      }
    }
  })

  it('lets ferries back out from each Island Harbor landing into open water', () => {
    const landings = linkspanBerths(map).filter(berth => berth.name === 'Island Harbor')
    expect(landings).toHaveLength(3)
    const docks = dockBoxes(map)
    for (const { terrainSegments, treeFraction } of Object.values(QUALITY_PRESETS)) {
      const world = colliderWorld(map, terrainSegments, treeFraction, hullShape('ferry'))
      for (const berth of landings) {
        expect(berthReachable(berth, map, 'quay')).toBe(true)
        const center = dockPoint(berth, 0, berth.thickness / 2 + FERRY_LOA / 2 + 0.8)
        const pose = { ...center, yaw: Math.PI / 2, speed: 0, sway: 0, yawRate: 0 }
        const tick = dockingTimer('ferry')
        tick(0, docks, pose, false, false)
        expect(tick(4, docks, pose, false, false)?.state).toBe('moored')
        expect(besidePackage(berth, { ...pose, moored: true, engines: false, sails: false }, 'ferry')).toBe(true)
        for (let distance = 0; distance <= 350; distance += 5) {
          expect(blocked(world, pose.x - distance, pose.z, pose.yaw, 0), `landing at ${pose.z}, ${distance} m astern`).toBe(false)
        }
      }
    }
  })

  it('keeps the East Harbor ferry approach clear beyond the old north pier', () => {
    // A narrow shoal can fall between samples of the low-resolution terrain.
    for (const preset of Object.values(QUALITY_PRESETS)) {
      const grid = buildTerrain(map, ...preset.terrainSegments)
      for (let py = 522.5; py < 526; py++) {
        for (let px = 885.5; px < 896; px++) {
          const { x, z } = chartToWorld(map, px, py)
          expect(map.heightAt(x, z)).toBeLessThan(-2)
          expect(terrainMeshHeight(grid, x, z)).toBeLessThan(-2)
        }
      }
    }
  })

  it('seats houses on the hillside and off the pontoons', () => {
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
