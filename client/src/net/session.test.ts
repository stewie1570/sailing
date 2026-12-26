import { HubConnectionBuilder, HubConnectionState, type HubConnection } from '@microsoft/signalr'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resetWind } from '../scene/boat/wind'
import type { ShipVisual } from './protocol'
import { hostGame, joinGame, leaveGame, myPlayerId, noteLocalShip } from './session'

const idle: ShipVisual = {
  x: 0, z: 0, yaw: 0, rudder: 0, port: 0, starboard: 0, speed: 0, sway: 0, sink: 0, ram: '',
  hoist: 0, boom: 0, jibHoist: 0, clew: 0, vane: 0, luff: 0, jibLuff: 0, spinHoist: 0, spinLuff: 0,
}
const send = vi.fn()
const events: Record<string, (...args: unknown[]) => void> = {}
function count(method: string) {
  return send.mock.calls.filter(([name]) => name === method).length
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('document', {})
  send.mockReset()
  vi.spyOn(HubConnectionBuilder.prototype, 'build').mockReturnValue({
    state: HubConnectionState.Connected, send, invoke: vi.fn(), start: vi.fn(), stop: vi.fn(),
    on(name: string, callback: typeof events[string]) { events[name] = callback },
    onclose() {}, onreconnecting() {}, onreconnected(callback: typeof events[string]) { events.reconnect = callback },
  } as unknown as HubConnection)
})

afterEach(async () => {
  await leaveGame()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('publishes only to occupied rooms and refreshes unchanged ship and wind samples', async () => {
  await hostGame('Skipper')
  noteLocalShip(idle)
  vi.advanceTimersByTime(1000)
  expect(send).not.toHaveBeenCalled()
  events.PeerArrived('GUEST222', 'Guest', false)
  vi.advanceTimersByTime(10000)
  expect(count('Ship')).toBe(10)
  expect(count('Wind')).toBe(2)
  events.PeerLeft('GUEST222')
  send.mockClear()
  vi.advanceTimersByTime(6000)
  expect(send).not.toHaveBeenCalled()
})

it('sends rounded changes on the next tick, including a detached tender and a stopped rammer', async () => {
  await hostGame('Skipper')
  events.PeerArrived('GUEST222', 'Guest', false)
  const tender = { ...idle, travel: 0.99999, depth: 0, pitch: 0, roll: 0 }
  const yacht = { ...idle, kind: 'eclipse' as const, tender }
  for (const sample of [yacht, { ...yacht, x: 0.001 }, { ...yacht, tender: { ...tender, travel: 1 } },
    { ...yacht, ram: 'GUEST222' }, { ...yacht, tender: undefined }, { ...yacht, x: 1 }]) {
    noteLocalShip(sample)
    vi.advanceTimersByTime(100)
  }
  expect(count('Ship')).toBe(5)
  expect(count('Wind')).toBe(1)
  resetWind(1, 5)
  vi.advanceTimersByTime(150)
  expect(count('Wind')).toBe(2)
})

it('retries a failed send and refreshes the guest pose on joins and reconnects', async () => {
  await joinGame('Guest', 'ABCD')
  events.Room({ code: 'ABCD', seats: [{ playerId: myPlayerId(), slot: 1 }] })
  noteLocalShip(idle)
  send.mockRejectedValueOnce(new Error('offline'))
  await vi.advanceTimersByTimeAsync(300)
  expect(count('Ship')).toBe(2)
  events.PeerArrived('GUEST333', 'New', false)
  vi.advanceTimersByTime(100)
  expect(count('Ship')).toBe(3)
  await events.reconnect()
  vi.advanceTimersByTime(100)
  expect(count('Ship')).toBe(4)
  expect(count('Wind')).toBe(0)
})
