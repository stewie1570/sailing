import { readProfileInputs, type ProfileAction } from '../../input/vesselProfiles'
import { rateStep, type PadSample } from '../../input/gamepad'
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

// Shared circular travel and centre detent for the two touch sticks.
function stickScale(vertical: number, horizontal: number) {
  const radius = Math.hypot(vertical, horizontal)
  return radius < 0.2 ? 0 : 1 / Math.max(1, radius)
}

export function stick(ahead: number, turn: number) {
  const scale = stickScale(ahead, turn)
  dive.ahead = scale ? ahead * scale : 0
  dive.turn = scale ? turn * scale : 0
}

export function thrustStick(up: number, slide: number) {
  // A slight vertical wobble during a sideways drag must not cancel depth hold.
  if (Math.abs(up) < 0.065) up = 0
  if (Math.abs(slide) < 0.065) slide = 0
  const scale = stickScale(up, slide)
  dive.up = scale ? up * scale : 0
  dive.slide = scale ? slide * scale : 0
}

export function toggleDepth() {
  dive.depthTarget = dive.depthTarget === null ? sub.depth : null
  sub.integral = 0
}

export function toggleCourse() {
  dive.headingTarget = dive.headingTarget === null ? telemetry.yaw : null
}

type DiveAxis = 'ahead' | 'turn' | 'up' | 'slide' | 'ballast'
const owned = new Set<DiveAxis>()
const pressed = new Set<ProfileAction>()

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

export function driveExpedition(kind: ExpeditionKind, pads: readonly PadSample[], dt: number, keys?: ReadonlySet<string>) {
  if (cradle.phase === 'launching' || cradle.phase === 'recovering') {
    pressed.clear()
    owned.clear()
    return
  }
  const read = readProfileInputs(kind, pads, keys)
  function rising(id: ProfileAction) {
    if (read(id) < 0.5) {
      pressed.delete(id)
      return false
    }
    if (pressed.has(id)) return false
    pressed.add(id)
    return true
  }
  if (kind === 'eclipse') {
    // Stick/trigger deflection sets the speed of the lever. The bridge
    // keeps the last order through release, disconnect and input changes.
    function move(current: number, positive: ProfileAction, negative: ProfileAction) {
      return rateStep(current, read(positive) - read(negative), 0.9, dt, -1, 1)
    }
    bridge.port = move(bridge.port, 'portAhead', 'portAstern')
    bridge.starboard = move(bridge.starboard, 'stbdAhead', 'stbdAstern')
    bridge.rudder = move(bridge.rudder, 'rudderStbd', 'rudderPort')
    bridge.bow = move(bridge.bow, 'bowStbd', 'bowPort')
    bridge.pod = move(bridge.pod, 'podAhead', 'podAstern')
    setAzimuth(bridge.az + (read('podPort') - read('podStbd')) * dt * 1.6)
    if (read('stop')) allStop()
    if (rising('launch') && !cradle.reason) cradle.requested = true
    for (const view of ['outside', 'port', 'center', 'starboard'] as const) {
      if (rising(view)) bridgeCamera.request = view
    }
  } else {
    // Triton's axes follow the input directly. Release only the axis the
    // device moved, leaving other touch controls and hold modes alone.
    function direct(key: DiveAxis, value: number) {
      if (value) owned.add(key)
      if (value || owned.delete(key)) dive[key] = value
    }
    direct('ahead', read('ahead') - read('reverse'))
    direct('turn', read('turnStbd') - read('turnPort'))
    direct('up', read('ascend') - read('descend'))
    direct('slide', read('slideStbd') - read('slidePort'))
    direct('ballast', read('flood') - read('blow'))
    if (read('hold')) dive.ballast = 0
    if (read('neutral')) {
      stick(0, 0)
      thrustStick(0, 0)
    }
    if (rising('depth')) toggleDepth()
    if (rising('course')) toggleCourse()
  }
  driveCamera(read, dt)
}
