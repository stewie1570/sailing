import { expect, it, vi } from 'vitest'
import { hullClearance } from './collision'
import { decideRam, RAM_TOUCH } from './ram'
import { hullShape } from './shapes'

const self = { x: 0, z: 0, yaw: 0, speed: 0 }
const peer = { ...self, id: 'peer', x: 6, pushed: false, sinking: false, ram: '' }

it('skips clearance when passing abeam, immune, sinking or already in contact', () => {
  const gap = vi.fn(() => 0)
  const passing = { ...peer, speed: 3 }
  const inbound = { ...passing, yaw: -Math.PI / 2 }
  expect(decideRam('me', self, [peer, passing, { ...inbound, sinking: true }], false, gap).sink).toBe(false)
  expect(decideRam('me', self, [inbound], true, gap).sink).toBe(false)
  expect(decideRam('me', self, [{ ...inbound, pushed: true }], false, gap).sink).toBe(true)
  expect(gap).not.toHaveBeenCalled()
})

it('honors stopped claims, close hits and the strongest outgoing claim', () => {
  const claimed = { ...peer, ram: 'me' }
  const inbound = { ...peer, speed: 2, yaw: -Math.PI / 2 }
  expect(decideRam('me', self, [claimed], false, () => RAM_TOUCH).sink).toBe(true)
  expect(decideRam('me', self, [claimed], false, () => RAM_TOUCH + 0.01).sink).toBe(false)
  expect(decideRam('me', self, [inbound], false, () => 0.5).sink).toBe(true)
  expect(decideRam('me', self, [inbound], false, () => 0.51).sink).toBe(false)
  const hit = { ...claimed, pushed: true }
  const glancing = { ...hit, id: 'second', z: 5 }
  expect(decideRam('me', { ...self, yaw: Math.PI / 2, speed: 3 }, [hit, glancing], false, () => 0))
    .toEqual({ sink: false, claim: 'peer' })
})

it('rejects only gaps strictly beyond the limit across rotated hull bands', () => {
  const sail = hullShape('sail')
  for (const kind of ['sail', 'ferry', 'motor', 'eclipse', 'triton']) {
    const other = hullShape(kind)
    for (const x of [0, 4.6, 6, 10, 16]) {
      const gap = (limit?: number) => hullClearance(sail, 0, 0, 0.15, 0, x, 2, -0.24, 0.08, other, limit)
      const exact = gap()
      for (const limit of [0.5, RAM_TOUCH, exact]) {
        expect(gap(limit)).toBe(exact <= limit ? exact : Infinity)
      }
    }
  }
})
