import { deflection, type PadSample } from '../../input/gamepad'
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
let depthButton = false, courseButton = false

export function resetExpedition() {
  bridgeCamera.reset()
  Object.assign(bridge, bridgeOrders())
  Object.assign(actual, bridgeOrders())
  Object.assign(dive, diveOrders())
  Object.assign(sub, subState())
  Object.assign(cradle, newCradle())
  owned.clear()
  depthButton = courseButton = false
}

// Take over a lever only on deflection. On return or disconnect, release
// only pad-owned controls so an idle pad doesn't erase touch input.
export function expeditionPad(kind: ExpeditionKind, pad: PadSample | undefined, dt: number) {
  if (cradle.phase === 'launching' || cradle.phase === 'recovering') return
  const button = (i: number) => Number((pad?.buttons[i] ?? 0) > 0.5)
  function axis(i: number) {
    const raw = pad?.axes[i] ?? 0
    return deflection(raw, 1) - deflection(raw, -1)
  }
  function lever<K extends string>(source: Record<K, number>, key: K, value: number) {
    if (value) owned.add(key)
    if (value || owned.delete(key)) source[key] = value || 0
  }
  if (kind === 'eclipse') {
    lever(bridge, 'port', -axis(1))
    lever(bridge, 'starboard', -axis(3))
    lever(bridge, 'rudder', axis(0))
    lever(bridge, 'bow', axis(2))
    lever(bridge, 'pod', (pad?.buttons[7] ?? 0) - (pad?.buttons[6] ?? 0))
    bridge.az = wrap(bridge.az + (button(14) - button(15)) * dt * 1.6)
  } else {
    lever(dive, 'ahead', -axis(1))
    lever(dive, 'turn', axis(0))
    lever(dive, 'up', -axis(3))
    lever(dive, 'ballast', button(4) - button(5))
    if (button(0) && !depthButton) toggleDepth()
    if (button(1) && !courseButton) toggleCourse()
    depthButton = !!button(0)
    courseButton = !!button(1)
  }
}
