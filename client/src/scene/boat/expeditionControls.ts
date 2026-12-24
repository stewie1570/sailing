import { readExpeditionInputs, type ExpeditionAction } from '../../input/expeditionBindings'
import type { PadSample } from '../../input/gamepad'
import { driveCamera } from '../cameraDrive'
import { createBridgeCamera } from './eclipseBridge'
import { newCradle } from './cradle'
import { bridgeOrders, diveOrders, subState, wrap } from './expeditionDynamics'
import { telemetry } from './telemetry'
import type { ExpeditionKind } from './vessel'

// Only the local helm writes orders. Remote models use ShipVisual exclusively.
export const bridge = bridgeOrders()
export const bridgeCamera = createBridgeCamera()
export const actual = bridgeOrders()
export const dive = diveOrders()
export const sub = subState()
export const cradle = newCradle()

export function setAzimuth(angle: number) {
  bridge.az = wrap(angle)
}

export function stick(ahead: number, turn: number) {
  // Latch the two axes together. A small central detent makes a full stop easy on touch.
  const radius = Math.hypot(ahead, turn)
  dive.ahead = radius < 0.2 ? 0 : ahead / Math.max(1, radius)
  dive.turn = radius < 0.2 ? 0 : turn / Math.max(1, radius)
}

export function toggleDepth() {
  dive.depthTarget = dive.depthTarget === null ? sub.depth : null
  sub.integral = 0
}

export function toggleCourse() {
  dive.headingTarget = dive.headingTarget === null ? telemetry.yaw : null
}

const owned = new Set<string>()
const pressed = new Set<ExpeditionAction>()

export function allStop() {
  Object.assign(bridge, bridgeOrders(), { az: bridge.az })
}

export function resetExpedition() {
  bridgeCamera.reset()
  Object.assign(bridge, bridgeOrders())
  Object.assign(actual, bridgeOrders())
  Object.assign(dive, diveOrders())
  Object.assign(sub, subState())
  Object.assign(cradle, newCradle())
  owned.clear()
  pressed.clear()
}

// Release only the levers driven by keys or a pad. An idle device must
// leave latched touch orders alone, including after closing settings.
export function driveExpedition(kind: ExpeditionKind, pads: readonly PadSample[], dt: number, keys?: ReadonlySet<string>) {
  if (cradle.phase === 'launching' || cradle.phase === 'recovering') {
    pressed.clear()
    owned.clear()
    return
  }
  const read = readExpeditionInputs(kind, pads, keys)
  function rising(id: ExpeditionAction) {
    if (read(id) < 0.5) {
      pressed.delete(id)
      return false
    }
    if (pressed.has(id)) return false
    pressed.add(id)
    return true
  }
  function lever<K extends string>(source: Record<K, number>, key: K, value: number) {
    if (value) owned.add(key)
    if (value || owned.delete(key)) source[key] = value || 0
  }
  if (kind === 'eclipse') {
    lever(bridge, 'port', read('portAhead') - read('portAstern'))
    lever(bridge, 'starboard', read('stbdAhead') - read('stbdAstern'))
    lever(bridge, 'rudder', read('rudderStbd') - read('rudderPort'))
    lever(bridge, 'bow', read('bowStbd') - read('bowPort'))
    lever(bridge, 'pod', read('podAhead') - read('podAstern'))
    setAzimuth(bridge.az + (read('podPort') - read('podStbd')) * dt * 1.6)
    if (read('stop')) allStop()
    if (rising('launch') && !cradle.reason) cradle.requested = true
    for (const view of ['outside', 'port', 'center', 'starboard'] as const) {
      if (rising(view)) bridgeCamera.request = view
    }
  } else {
    lever(dive, 'ahead', read('ahead') - read('reverse'))
    lever(dive, 'turn', read('turnStbd') - read('turnPort'))
    lever(dive, 'up', read('ascend') - read('descend'))
    lever(dive, 'ballast', read('flood') - read('blow'))
    if (read('hold')) dive.ballast = 0
    if (read('neutral')) stick(0, 0)
    if (rising('depth')) toggleDepth()
    if (rising('course')) toggleCourse()
  }
  driveCamera(read, dt)
}
