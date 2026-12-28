import * as signalR from '@microsoft/signalr'
import { useSyncExternalStore } from 'react'
import { resetHelm } from '../scene/boat/helm'
import { resetPods } from '../scene/boat/pods'
import { resetSail } from '../scene/boat/sail'
import { telemetry } from '../scene/boat/telemetry'
import { getVessel, vesselKind, type VesselKind } from '../scene/boat/vessel'
import { followWind, getWind, releaseWind, resetWind } from '../scene/boat/wind'
import { gameMinutes, startDay } from '../scene/dayClock'
import { fogSeconds, startFog } from '../scene/fog'
import { endGameFullscreen, restoreGameFullscreen } from '../ui/fullscreen'
import { clearAis, receiveAis } from './aisMail'
import {
  MAX_SAILORS,
  isRoomCode,
  randomCode,
  randomPlayerId,
  sailorName,
  type RoomMessage,
  type Seat,
  type ShipMessage,
  type ShipVisual,
  type WindSample,
} from './protocol'

export type PlayRole = 'solo' | 'host' | 'guest'
export type LinkStatus = 'off' | 'connecting' | 'up' | 'down'

export interface SessionState {
  phase: 'menu' | 'connecting' | 'sailing'
  role: PlayRole | null
  code: string | null
  playerId: string
  name: string
  error: string | null
  notice: string | null
  latencyMs: number | null
  link: LinkStatus
  roster: readonly Seat[]
}

const NAME_KEY = 'sailing.sailor'
const JOIN_WAIT_MS = 4000
const CONNECT_MS = 12000
const SHIP_MS = 100
const WIND_MS = 250
const ROSTER_MS = 100
const STALE_SHIP_MS = 3000

// Compare the rounded wire fields, including the yacht's nested tender.
// Each sample of a given kind has the same keys, even for stowed gear.
function sameSample<T extends object>(sample: T, previous: T): boolean {
  for (const key in sample) {
    const a = sample[key], b = previous[key]
    if (a === b) continue
    if (a && b && typeof a === 'object' && typeof b === 'object' && sameSample(a, b)) continue
    return false
  }
  return true
}

// These relays have no return value. SignalR send avoids requesting a
// completion frame for every sample. Keep periodic full snapshots so a
// lost update can recover and stationary hulls never time out.
function snapshotSender<T extends object>(method: 'Ship' | 'Wind', heartbeatMs: number) {
  let last: T | undefined
  let refreshAt = 0
  return {
    reset() { last = undefined },
    async send(conn: signalR.HubConnection, sample: T) {
      const now = performance.now()
      if (last && now < refreshAt && sameSample(sample, last)) return
      last = sample
      refreshAt = now + heartbeatMs
      try {
        await conn.send(method, sample)
      } catch {
        if (last === sample) last = undefined
      }
    },
  }
}

const shipSender = snapshotSender<ShipMessage>('Ship', STALE_SHIP_MS / 3)
const windSender = snapshotSender<WindSample>('Wind', 5000)

interface RemoteShip extends ShipMessage {
  at: number
  deployed?: ShipMessage
}

let state: SessionState = {
  phase: 'menu',
  role: null,
  code: null,
  playerId: randomPlayerId(),
  name: loadName(),
  error: null,
  notice: null,
  latencyMs: null,
  link: 'off',
  roster: [],
}

const listeners = new Set<() => void>()

function update(patch: Partial<SessionState>) {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}

export function dismissMenuMessage() {
  update({ notice: null, error: null })
}

export function myPlayerId(): string {
  return state.playerId
}

export function sessionSnapshot(): SessionState {
  return state
}

export function useSession(): SessionState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    sessionSnapshot,
  )
}

/** Spawn index for this device. Captured when the lake mounts; later roster edits must not move the hull. */
export function useMySlot(): number {
  const session = useSession()
  if (session.role !== 'guest') return 0
  return session.roster.find((seat) => seat.playerId === session.playerId)?.slot ?? 0
}

const ships = new Map<string, RemoteShip>()
let shipOrder: readonly string[] = []
const shipListeners = new Set<() => void>()

/** '' until the first packet. After that, the hull they are actually driving. */
export function useShipKind(playerId: string): '' | VesselKind {
  return useSyncExternalStore(
    (cb) => {
      shipListeners.add(cb)
      return () => shipListeners.delete(cb)
    },
    () => {
      const ship = ships.get(playerId)
      if (!ship) return ''
      return vesselKind(ship.kind)
    },
  )
}

export function useRemoteShipIds(): readonly string[] {
  return useSyncExternalStore(
    (cb) => {
      shipListeners.add(cb)
      return () => shipListeners.delete(cb)
    },
    () => shipOrder,
  )
}

export function remoteShip(playerId: string): RemoteShip | undefined {
  return ships.get(playerId)
}

export function shipIsFresh(playerId: string, now = performance.now()): boolean {
  const ship = ships.get(playerId)
  return !!ship && now - ship.at < STALE_SHIP_MS
}

/** Hulls the owner is still publishing. A stale boat is hidden, so it is not solid either. */
export function eachFreshShip(visit: (ship: ShipMessage) => void) {
  const now = performance.now()
  for (const ship of ships.values()) {
    if (now - ship.at >= STALE_SHIP_MS) continue
    visit(ship)
    // Both hulls belong to one seat. Only the detached sub occupies water.
    if (ship.deployed) visit(ship.deployed)
  }
}

const localShip: ShipVisual & { fresh: boolean } = {
  fresh: false,
  kind: 'sail',
  x: 0,
  z: 0,
  yaw: 0,
  rudder: 0,
  port: 0,
  starboard: 0,
  hoist: 0,
  boom: 0,
  jibHoist: 0,
  clew: 0,
  vane: 0,
  luff: 0,
  jibLuff: 0,
  spinHoist: 0,
  spinLuff: 0,
  speed: 0,
  sway: 0,
  sink: 0,
  ram: '',
  bowAz: 0,
  sternAz: 0,
  bowThrust: 0,
  sternThrust: 0,
}

/** Written every sim frame. The network loop copies it; the sim does not wait on the socket. */
export function noteLocalShip(visual: ShipVisual) {
  localShip.kind = vesselKind(visual.kind ?? getVessel())
  localShip.x = visual.x
  localShip.z = visual.z
  localShip.yaw = visual.yaw
  localShip.rudder = visual.rudder
  localShip.port = visual.port
  localShip.starboard = visual.starboard
  localShip.hoist = visual.hoist
  localShip.boom = visual.boom
  localShip.jibHoist = visual.jibHoist
  localShip.clew = visual.clew
  localShip.jibPort = visual.jibPort
  localShip.jibStarboard = visual.jibStarboard
  localShip.spinHalf = visual.spinHalf
  localShip.poleSide = visual.poleSide
  localShip.vane = visual.vane
  localShip.luff = visual.luff
  localShip.jibLuff = visual.jibLuff
  localShip.spinHoist = visual.spinHoist
  localShip.spinLuff = visual.spinLuff
  localShip.speed = visual.speed
  localShip.sway = visual.sway
  localShip.sink = visual.sink
  localShip.ram = visual.ram
  localShip.bowAz = visual.bowAz ?? 0
  localShip.sternAz = visual.sternAz ?? 0
  localShip.bowThrust = visual.bowThrust ?? 0
  localShip.sternThrust = visual.sternThrust ?? 0
  localShip.depth = visual.depth
  localShip.pitch = visual.pitch
  localShip.roll = visual.roll
  localShip.carrier = visual.carrier
  localShip.tender = visual.tender
  localShip.fresh = true
}

let connection: signalR.HubConnection | null = null
let op = 0
let hostSeats: Seat[] = []
let joinTimer: ReturnType<typeof setTimeout> | null = null
let joinExtended = false
let rosterTimer: ReturnType<typeof setTimeout> | null = null
let closeTimer: ReturnType<typeof setTimeout> | null = null
let shipTimer: ReturnType<typeof setInterval> | null = null
let windTimer: ReturnType<typeof setInterval> | null = null
let pingTimer: ReturnType<typeof setInterval> | null = null
let nextPresentAt = 0

function loadName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

function rememberName(raw: string) {
  const name = sailorName(raw)
  try {
    localStorage.setItem(NAME_KEY, name)
  } catch {
    /* private mode */
  }
  return name
}

function clearShips() {
  if (ships.size === 0) return
  ships.clear()
  shipOrder = []
  shipListeners.forEach((listener) => listener())
}

function rememberShip(ship: ShipMessage) {
  if (ship.playerId === state.playerId) return
  const known = ships.get(ship.playerId)
  // Cache this chart and collision contact at network cadence, outside the frame loop.
  const deployed: ShipMessage | undefined = ship.tender?.travel === 1
    ? { ...ship, ...ship.tender, kind: 'triton', tender: undefined, name: ship.name + ' · Triton' }
    : undefined
  if (known) {
    known.name = ship.name
    known.x = ship.x
    known.z = ship.z
    known.yaw = ship.yaw
    known.rudder = ship.rudder
    known.port = ship.port
    known.starboard = ship.starboard
    known.hoist = ship.hoist
    known.boom = ship.boom
    known.jibHoist = ship.jibHoist
    known.clew = ship.clew
    known.jibPort = ship.jibPort
    known.jibStarboard = ship.jibStarboard
    known.spinHalf = ship.spinHalf
    known.poleSide = ship.poleSide
    known.vane = ship.vane
    known.luff = ship.luff
    known.jibLuff = ship.jibLuff
    known.spinHoist = ship.spinHoist || 0
    known.spinLuff = ship.spinLuff || 0
    known.speed = ship.speed
    known.sway = ship.sway
    known.sink = Number.isFinite(ship.sink) ? ship.sink : 0
    known.ram = typeof ship.ram === 'string' ? ship.ram : ''
    known.kind = vesselKind(ship.kind)
    known.depth = ship.depth
    known.pitch = ship.pitch
    known.roll = ship.roll
    known.carrier = ship.carrier
    known.tender = ship.tender
    known.deployed = deployed
    known.bowAz = ship.bowAz || 0
    known.sternAz = ship.sternAz || 0
    known.bowThrust = ship.bowThrust || 0
    known.sternThrust = ship.sternThrust || 0
    known.at = performance.now()
    return
  }
  ships.set(ship.playerId, {
    ...ship,
    deployed,
    kind: vesselKind(ship.kind),
    bowAz: ship.bowAz || 0,
    sternAz: ship.sternAz || 0,
    bowThrust: ship.bowThrust || 0,
    sternThrust: ship.sternThrust || 0,
    sink: Number.isFinite(ship.sink) ? ship.sink : 0,
    ram: typeof ship.ram === 'string' ? ship.ram : '',
    at: performance.now(),
  })
  shipOrder = [...ships.keys()]
  shipListeners.forEach((listener) => listener())
}

function forgetShip(playerId: string) {
  if (!ships.delete(playerId)) return
  shipOrder = [...ships.keys()]
  shipListeners.forEach((listener) => listener())
}

function clearJoinTimeout() {
  if (joinTimer) clearTimeout(joinTimer)
  joinTimer = null
}

function armJoinTimeout() {
  clearJoinTimeout()
  joinTimer = setTimeout(() => {
    joinTimer = null
    if (state.link === 'down' || offline()) {
      roomFailed('The host didn’t respond. Check the room code and try again.')
      return
    }
    void drop('No room with that code.')
  }, JOIN_WAIT_MS)
}

function clearRoomClose() {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = null
}

function armRoomClose() {
  if (closeTimer) return
  closeTimer = setTimeout(() => {
    closeTimer = null
    if (state.role !== 'guest') return
    void drop('The host left.')
  }, 5000)
}

function stopOutbound() {
  shipSender.reset()
  windSender.reset()
  if (shipTimer) clearInterval(shipTimer)
  if (windTimer) clearInterval(windTimer)
  shipTimer = null
  windTimer = null
  if (rosterTimer) clearTimeout(rosterTimer)
  rosterTimer = null
}

function stopPing() {
  if (pingTimer) clearInterval(pingTimer)
  pingTimer = null
}

async function shutdown() {
  clearJoinTimeout()
  clearRoomClose()
  stopOutbound()
  stopPing()
  const conn = connection
  connection = null
  if (!conn) return
  try {
    await conn.stop()
  } catch {
    /* already stopped */
  }
}

function resetMatch(notice: string | null, error: string | null = null) {
  endGameFullscreen()
  hostSeats = []
  localShip.fresh = false
  clearShips()
  clearAis()
  releaseWind()
  clearJoinTimeout()
  clearRoomClose()
  update({
    phase: 'menu',
    role: null,
    code: null,
    error,
    notice,
    latencyMs: null,
    link: 'off',
    roster: [],
  })
}

const offlineRoom = 'You’re offline. Reconnect to host or join a room, or switch to Single player.'
const unavailableRoom = 'Couldn’t reach the multiplayer server. Try again or switch to Single player.'

function offline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

// A silent network can leave either negotiation or a hub call pending.
async function withTimeout<T>(request: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Timed out')), ms)
    })
    return await Promise.race([request, timeout])
  } finally {
    clearTimeout(timer)
  }
}

function roomFailed(message: string) {
  op++
  // Detach immediately. Waiting for a dead socket to stop can block solo play.
  void shutdown()
  resetMatch(null, offline() ? offlineRoom : message)
}

function publishRoster() {
  update({ roster: hostSeats.map((seat) => ({ ...seat })) })
}

function freeSlot(seats: readonly Seat[]): number {
  const used = new Set(seats.map((seat) => seat.slot))
  let slot = 0
  while (used.has(slot)) slot++
  return slot
}

function scheduleRosterBroadcast() {
  if (rosterTimer) return
  rosterTimer = setTimeout(() => {
    rosterTimer = null
    void broadcastRoster()
  }, ROSTER_MS)
}

async function broadcastRoster() {
  const conn = connection
  if (!conn || state.role !== 'host' || state.code == null) return
  if (conn.state !== signalR.HubConnectionState.Connected) return
  const message: RoomMessage = {
    code: state.code,
    gameMinutes: gameMinutes(),
    fogSeconds: fogSeconds(),
    seats: hostSeats.map((seat) => ({ ...seat })),
    wind: windSample(),
  }
  try {
    await conn.invoke('Room', message)
  } catch {
    /* the next change sends another snapshot */
  }
}

function acceptHost() {
  if (state.phase !== 'sailing') {
    startDay()
    startFog()
  }
  hostSeats = [{ playerId: state.playerId, name: state.name, host: true, slot: 0 }]
  publishRoster()
  update({ phase: 'sailing', link: 'up', error: null, notice: null })
  // No ship or wind timers until the first guest arrives.
  stopOutbound()
  scheduleRosterBroadcast()
}

function startOutbound() {
  stopOutbound()
  shipTimer = setInterval(sendShip, SHIP_MS)
  if (state.role === 'host') windTimer = setInterval(sendWind, WIND_MS)
}

function sendShip() {
  const conn = connection
  if (!localShip.fresh || !conn || state.phase !== 'sailing') return
  if (state.role !== 'host' && state.role !== 'guest') return
  if (conn.state !== signalR.HubConnectionState.Connected) return
  const sub = localShip.tender
  const message: ShipMessage = {
    playerId: state.playerId,
    name: state.name,
    x: round(localShip.x, 2),
    z: round(localShip.z, 2),
    yaw: round(localShip.yaw, 4),
    rudder: round(localShip.rudder, 3),
    port: round(localShip.port, 3),
    starboard: round(localShip.starboard, 3),
    hoist: round(localShip.hoist, 3),
    boom: round(localShip.boom, 4),
    jibHoist: round(localShip.jibHoist, 3),
    clew: round(localShip.clew, 4),
    jibPort: localShip.jibPort == null ? undefined : round(localShip.jibPort, 3),
    jibStarboard: localShip.jibStarboard == null ? undefined : round(localShip.jibStarboard, 3),
    spinHalf: localShip.spinHoist > 0 ? round(localShip.spinHalf ?? 0, 4) : undefined,
    poleSide: localShip.spinHoist > 0 ? localShip.poleSide : undefined,
    vane: round(localShip.vane, 4),
    luff: round(localShip.luff, 3),
    jibLuff: round(localShip.jibLuff, 3),
    spinHoist: round(localShip.spinHoist, 3),
    spinLuff: round(localShip.spinLuff, 3),
    speed: round(localShip.speed, 2),
    sway: round(localShip.sway, 2),
    sink: round(localShip.sink, 2),
    ...(localShip.kind === 'triton' && {
      depth: round(localShip.depth ?? 0, 2),
      pitch: round(localShip.pitch ?? 0, 4),
      roll: round(localShip.roll ?? 0, 4),
      carrier: localShip.carrier,
    }),
    tender: sub && {
      x: round(sub.x, 2), z: round(sub.z, 2), yaw: round(sub.yaw, 4),
      speed: round(sub.speed, 2), sway: round(sub.sway, 2), sink: round(sub.sink, 2),
      depth: round(sub.depth, 2), pitch: round(sub.pitch, 4), roll: round(sub.roll, 4),
      port: round(sub.port, 3), starboard: round(sub.starboard, 3),
      // Exactly 1 identifies a deployed hull, even on the final frame of a lift.
      travel: sub.travel === 1 ? 1 : Math.min(0.9999, round(sub.travel, 4)),
    },
    ram: localShip.ram,
    kind: vesselKind(localShip.kind),
    bowAz: round(localShip.bowAz ?? 0, 4),
    sternAz: round(localShip.sternAz ?? 0, 4),
    bowThrust: round(localShip.bowThrust ?? 0, 3),
    sternThrust: round(localShip.sternThrust ?? 0, 3),
  }
  void shipSender.send(conn, message)
}

function windSample(): WindSample {
  const wind = getWind()
  return {
    blowYaw: round(wind.blowYaw, 4),
    speed: round(wind.speed, 3),
    shifting: wind.shifting,
    waveScale: round(wind.waveScale, 4),
  }
}

function sendWind() {
  const conn = connection
  if (!conn || state.role !== 'host' || conn.state !== signalR.HubConnectionState.Connected) return
  void windSender.send(conn, windSample())
}

function round(value: number, places: number) {
  const scale = 10 ** places
  return Math.round(value * scale) / scale
}

function onPeerArrived(playerId: string, name: string, hostClaim: boolean) {
  if (playerId === state.playerId) return
  // The hub doesn't retain poses. New peers need our next tick even at rest.
  shipSender.reset()
  if (state.role !== 'host') return
  if (hostClaim) {
    void dismiss(playerId, 'taken')
    return
  }
  const existing = hostSeats.find((seat) => seat.playerId === playerId)
  if (existing) {
    existing.name = name
    publishRoster()
    scheduleRosterBroadcast()
    return
  }
  if (hostSeats.length >= MAX_SAILORS) {
    void dismiss(playerId, 'full')
    return
  }
  hostSeats.push({ playerId, name, host: false, slot: freeSlot(hostSeats) })
  if (hostSeats.length === 2) startOutbound()
  publishRoster()
  scheduleRosterBroadcast()
}

function onPeerLeft(playerId: string) {
  forgetShip(playerId)
  if (state.role === 'host') {
    const next = hostSeats.filter((seat) => seat.playerId !== playerId)
    if (next.length === hostSeats.length) return
    hostSeats = next
    if (hostSeats.length === 1) stopOutbound()
    publishRoster()
    scheduleRosterBroadcast()
    return
  }
  if (state.role === 'guest' && state.roster.some((seat) => seat.playerId === playerId && seat.host)) {
    armRoomClose()
  }
}

function onRoom(room: RoomMessage) {
  if (state.role !== 'guest' || room.code !== state.code) return
  const seats = Array.isArray(room.seats) ? room.seats : []
  const wind = room.wind
  if (wind && Number.isFinite(wind.blowYaw) && Number.isFinite(wind.speed)) {
    followWind(wind.blowYaw, wind.speed, !!wind.shifting, state.phase !== 'sailing', wind.waveScale)
  }
  const mine = seats.some((seat) => seat.playerId === state.playerId)
  if (!mine) {
    if (state.phase === 'sailing') requestPresent()
    return
  }
  const seconds = room.fogSeconds
  if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0) {
    startFog(seconds)
  } else if (state.phase !== 'sailing') {
    startFog()
  }
  const minutes = room.gameMinutes
  if (typeof minutes === 'number' && minutes >= 0 && minutes < 24 * 60) {
    startDay(minutes)
  } else if (state.phase !== 'sailing') {
    startDay()
  }
  clearJoinTimeout()
  clearRoomClose()
  for (const id of shipOrder) {
    if (!seats.some((seat) => seat.playerId === id)) forgetShip(id)
  }
  update({
    phase: 'sailing',
    link: 'up',
    roster: seats.map((seat) => ({ ...seat })),
    error: null,
    notice: null,
  })
}

function onHail(fromId: string, fromName: string, toId: string, text: string) {
  if (state.role !== 'host' && state.role !== 'guest') return
  if (typeof fromId !== 'string' || typeof text !== 'string') return
  if (toId !== state.playerId) return
  receiveAis(fromId, typeof fromName === 'string' ? fromName : 'Sailor', text)
}

/** Hand one AIS text to the room. The server stamps the sender. Null means it went out. */
export async function sendHail(toPlayerId: string, text: string): Promise<string | null> {
  const conn = connection
  if (!conn || (state.role !== 'host' && state.role !== 'guest') || state.phase !== 'sailing') return 'Not in a room.'
  if (offline() || conn.state !== signalR.HubConnectionState.Connected) {
    return 'Message not sent. Try again when connected.'
  }
  try {
    await withTimeout(conn.invoke('Hail', toPlayerId, text), 8000)
    return null
  } catch (err) {
    // Only display known validation messages, never SignalR or transport details.
    const reason = err instanceof Error && ['Choose another boat.', 'Write a message.', 'Wait a moment.']
      .find(text => err.message.endsWith(text))
    return reason || 'Couldn’t confirm delivery. Check your connection.'
  }
}

function onWind(wind: WindSample) {
  if (state.role !== 'guest') return
  if (!Number.isFinite(wind.blowYaw) || !Number.isFinite(wind.speed)) return
  followWind(wind.blowYaw, wind.speed, !!wind.shifting, false, wind.waveScale)
}

function onHostReady() {
  if (state.role !== 'guest') return
  clearRoomClose()
  requestPresent()
  if (state.phase !== 'sailing' && !joinExtended) {
    joinExtended = true
    armJoinTimeout()
  }
}

function requestPresent() {
  const conn = connection
  if (!conn || conn.state !== signalR.HubConnectionState.Connected) return
  const now = performance.now()
  if (now < nextPresentAt) return
  nextPresentAt = now + 2000
  void conn.invoke('Present').catch(() => {})
}

async function dismiss(playerId: string, reason: 'full' | 'taken') {
  const conn = connection
  if (!conn || conn.state !== signalR.HubConnectionState.Connected) return
  try {
    await conn.invoke('Dismiss', playerId, reason)
  } catch {
    /* they will time out on their side */
  }
}

function onDismissed(playerId: string, reason: string) {
  if (playerId !== state.playerId) return
  void drop(reason === 'full' ? 'That room is full.' : 'That code is already in use.')
}

function onRoomClosed() {
  if (state.role !== 'guest') return
  void drop('The host left.')
}

function wire(conn: signalR.HubConnection) {
  // A previous socket can finish closing after another session has started.
  function on<T extends unknown[]>(name: string, handler: (...args: T) => void) {
    conn.on(name, (...args: T) => {
      if (connection === conn) handler(...args)
    })
  }
  on('HostReady', onHostReady)
  on('PeerArrived', onPeerArrived)
  on('PeerLeft', onPeerLeft)
  on('Room', onRoom)
  on('Ship', (ship: ShipMessage) => {
    if (!ship || ship.playerId === state.playerId) return
    if (state.role !== 'host' && state.role !== 'guest') return
    rememberShip(ship)
  })
  on('Wind', onWind)
  on('Hail', onHail)
  on('Dismissed', onDismissed)
  on('RoomClosed', onRoomClosed)
  conn.onreconnecting(() => {
    if (connection !== conn) return
    clearJoinTimeout()
    clearRoomClose()
    update({ link: 'down', latencyMs: null })
  })
  conn.onreconnected(() => {
    if (connection === conn) return reenter(conn)
  })
  conn.onclose(() => {
    if (connection !== conn) return
    roomFailed('Lost the multiplayer connection. Try rejoining or switch to Single player.')
  })
}

async function reenter(conn: signalR.HubConnection) {
  try {
    if (state.role === 'host' && state.code) {
      await withTimeout(conn.invoke('Host', state.code, state.playerId, state.name), CONNECT_MS)
      if (connection !== conn) return
      acceptHost()
    } else if (state.role === 'guest' && state.code) {
      // The relay accepts any valid code. Only a roster from the host
      // confirms the room still exists. onRoom restores the link.
      await withTimeout(conn.invoke('Join', state.code, state.playerId, state.name), CONNECT_MS)
      if (connection !== conn) return
      shipSender.reset()
      if (state.link === 'down') armJoinTimeout()
    }
  } catch {
    if (connection === conn && conn.state === signalR.HubConnectionState.Connected) {
      roomFailed('Couldn’t rejoin the room. Check with the host or switch to Single player.')
    }
  }
}

function startPing(conn: signalR.HubConnection) {
  stopPing()
  const ping = async () => {
    if (conn.state !== signalR.HubConnectionState.Connected) return
    const sent = performance.now()
    try {
      await conn.invoke('Ping', Date.now())
      if (connection === conn) update({ latencyMs: Math.round(performance.now() - sent) })
    } catch {
      /* next tick */
    }
  }
  void ping()
  pingTimer = setInterval(() => void ping(), 5000)
}

async function connect(token: number): Promise<signalR.HubConnection> {
  await shutdown()
  if (token !== op) throw new Error('cancelled')
  const conn = new signalR.HubConnectionBuilder()
    .withUrl('/hubs/game')
    .withAutomaticReconnect([0, 1000, 3000, 5000])
    .configureLogging(signalR.LogLevel.Warning)
    .build()
  wire(conn)
  connection = conn
  update({ link: 'connecting', error: null, notice: null })
  await withTimeout(conn.start(), CONNECT_MS)
  if (token !== op || connection !== conn) throw new Error('cancelled')
  startPing(conn)
  return conn
}

function prepareBoat() {
  restoreGameFullscreen()
  localShip.fresh = false
  telemetry.ready = false
  resetHelm()
  resetPods()
  resetSail()
  clearAis()
}

export function sailAlone(rawName: string) {
  op++
  void shutdown()
  const name = rememberName(rawName)
  prepareBoat()
  releaseWind()
  resetWind()
  startDay()
  startFog()
  clearShips()
  hostSeats = []
  update({
    phase: 'sailing',
    role: 'solo',
    name,
    code: null,
    error: null,
    notice: null,
    latencyMs: null,
    link: 'off',
    roster: [],
  })
}

export async function hostGame(rawName: string) {
  return enterRoom('host', rawName, randomCode())
}

export async function joinGame(rawName: string, rawCode: string) {
  const code = rawCode.trim().toUpperCase()
  if (!isRoomCode(code)) {
    update({ error: 'Enter the 4-character code.', notice: null })
    return
  }
  return enterRoom('guest', rawName, code)
}

async function enterRoom(role: 'host' | 'guest', rawName: string, code: string) {
  if (offline()) {
    update({ error: offlineRoom, notice: null })
    return
  }
  const token = ++op
  const name = rememberName(rawName)
  prepareBoat()
  if (role === 'host') {
    releaseWind()
    resetWind()
  }
  hostSeats = []
  clearShips()
  joinExtended = false
  nextPresentAt = 0
  update({
    phase: 'connecting',
    role,
    name,
    code,
    error: null,
    notice: null,
    roster: [],
    link: 'connecting',
  })
  try {
    const conn = await connect(token)
    if (token !== op) return
    const method = role === 'host' ? 'Host' : 'Join'
    await withTimeout(conn.invoke(method, code, state.playerId, name), CONNECT_MS)
    if (token !== op) return
    if (role === 'host') {
      acceptHost()
    } else {
      update({ link: 'up' })
      if (state.phase !== 'sailing') armJoinTimeout()
      startOutbound()
    }
  } catch {
    if (token === op) roomFailed(unavailableRoom)
  }
}

export async function leaveGame(notice: string | null = null) {
  // Before any await, so the Leave click is still a user gesture and the browser will exit.
  endGameFullscreen()
  const token = ++op
  const conn = connection
  const role = state.role
  if (conn && conn.state === signalR.HubConnectionState.Connected) {
    try {
      if (role === 'host') await withTimeout(conn.invoke('CloseRoom'), 1500)
      else if (role === 'guest') await withTimeout(conn.invoke('Leave'), 1500)
    } catch {
      /* dropping the socket still tells the room */
    }
  }
  if (token !== op) return
  void shutdown()
  resetMatch(notice)
}

async function drop(notice: string) {
  endGameFullscreen()
  const token = ++op
  const conn = connection
  if (conn && conn.state === signalR.HubConnectionState.Connected) {
    try {
      await withTimeout(conn.invoke('Leave'), 1500)
    } catch {
      /* socket is going anyway */
    }
  }
  if (token !== op) return
  void shutdown()
  resetMatch(notice)
}
