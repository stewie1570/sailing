import { HubConnectionBuilder, HubConnectionState, type HubConnection } from '@microsoft/signalr'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resetWind } from '../scene/boat/wind'
import type { ShipVisual } from './protocol'
import { hostGame, joinGame, leaveGame, myPlayerId, mySlot, noteLocalShip, sailAlone, sendHail, sessionSnapshot } from './session'

const idle: ShipVisual = {
  x: 0, z: 0, yaw: 0, rudder: 0, port: 0, starboard: 0, speed: 0, sway: 0, sink: 0, ram: '',
  hoist: 0, boom: 0, jibHoist: 0, clew: 0, vane: 0, luff: 0, jibLuff: 0, spinHoist: 0, spinLuff: 0,
}
const send = vi.fn()
const invoke = vi.fn()
const start = vi.fn()
const events: Record<string, (...args: unknown[]) => void> = {}
function count(method: string) {
  return send.mock.calls.filter(([name]) => name === method).length
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('document', {})
  send.mockReset()
  invoke.mockReset()
  start.mockReset()
  vi.spyOn(HubConnectionBuilder.prototype, 'build').mockReturnValue({
    state: HubConnectionState.Connected, send, invoke, start, stop: vi.fn(),
    on(name: string, callback: typeof events[string]) { events[name] = callback },
    onclose(callback: typeof events[string]) { events.close = callback },
    onreconnecting(callback: typeof events[string]) { events.down = callback },
    onreconnected(callback: typeof events[string]) { events.reconnect = callback },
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
  expect(mySlot()).toBe(0)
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
  expect(mySlot()).toBe(1)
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

it('keeps the menu usable offline without starting a socket', async () => {
  vi.stubGlobal('navigator', { onLine: false })
  await hostGame('Sam')
  expect(sessionSnapshot().error).toContain('offline')
  await joinGame('Sam', 'ABCD')
  expect(sessionSnapshot().error).toContain('Single player')
  expect(start).not.toHaveBeenCalled()
  sailAlone('Sam')
  expect(sessionSnapshot()).toMatchObject({ role: 'solo', error: null })
  expect(mySlot()).toBeUndefined()
})

it('times out a silent negotiation and ignores late completion after launching solo', async () => {
  let finish!: () => void
  start.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  const pending = hostGame('Sam')
  await vi.advanceTimersByTimeAsync(12000)
  await pending
  expect(sessionSnapshot()).toMatchObject({ phase: 'menu', error: expect.stringContaining('Try again') })
  sailAlone('Sam')
  finish()
  events.close()
  await vi.advanceTimersByTimeAsync(1)
  expect(sessionSnapshot().role).toBe('solo')
})

it('shows an actionable message when a room cannot be restored', async () => {
  await hostGame('Sam')
  events.down()
  invoke.mockRejectedValueOnce(new Error('HTTP 503'))
  await events.reconnect()
  expect(sessionSnapshot()).toMatchObject({ phase: 'menu', error: expect.stringContaining('rejoin') })
})

it('requires a fresh roster after reconnecting to the relay', async () => {
  await joinGame('Sam', 'ABCD')
  events.Room({ code: 'ABCD', seats: [{ playerId: myPlayerId(), slot: 1 }] })
  events.down()
  await events.reconnect()
  expect(sessionSnapshot().link).toBe('down')
  await vi.advanceTimersByTimeAsync(4000)
  expect(sessionSnapshot()).toMatchObject({ phase: 'menu', error: expect.stringContaining('host') })
})

it('keeps validation feedback but hides transport errors in messages', async () => {
  await hostGame('Sam')
  invoke.mockRejectedValueOnce(new Error('HubException: Wait a moment.'))
  expect(await sendHail('GUEST222', 'Hey')).toBe('Wait a moment.')
  invoke.mockRejectedValueOnce(new Error('HTTP 503'))
  expect(await sendHail('GUEST222', 'Hey')).toContain('Check your connection')
})

it.each(['host', 'join'])('requests fullscreen synchronously on %s and exits if connection fails', async mode => {
  const requestFullscreen = vi.fn(() => {
    Object.assign(document, { fullscreenElement: document.documentElement })
  })
  const exitFullscreen = vi.fn(() => {
    Object.assign(document, { fullscreenElement: null })
  })
  Object.assign(document, { documentElement: { requestFullscreen }, exitFullscreen })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => key === 'sailing.fullscreen' ? 'true' : null,
    setItem: vi.fn(),
  })
  start.mockRejectedValueOnce(new Error('unavailable'))
  const pending = mode === 'host' ? hostGame('Sam') : joinGame('Sam', 'ABCD')
  expect(requestFullscreen).toHaveBeenCalledOnce()
  await pending
  expect(sessionSnapshot().phase).toBe('menu')
  expect(exitFullscreen).toHaveBeenCalledOnce()
})
