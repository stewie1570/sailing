import type { HelmMode } from '../scene/boat/helm'

/** One physical control on a pad: a button, or one end of an axis. */
export interface Binding {
  padId: string
  source: 'button' | 'axis'
  index: number
  /** Axis end that means "do this". +1 is the positive axis value. */
  sign: 1 | -1
}

export interface ActionDef {
  id: ActionId
  label: string
  group: 'Mode' | 'Camera' | 'Steering' | 'Engines' | 'Sails'
}

export const ACTIONS = [
  { id: 'toggleHelm', label: 'Switch engine / sailing', group: 'Mode' },
  { id: 'toggleHeadingHold', label: 'Hold heading', group: 'Mode' },
  { id: 'zoomIn', label: 'Zoom in', group: 'Camera' },
  { id: 'zoomOut', label: 'Zoom out', group: 'Camera' },
  { id: 'lookPort', label: 'Look to port', group: 'Camera' },
  { id: 'lookStbd', label: 'Look to starboard', group: 'Camera' },
  { id: 'lookUp', label: 'Look up', group: 'Camera' },
  { id: 'lookDown', label: 'Look down', group: 'Camera' },
  { id: 'rudderPort', label: 'Rudder to port', group: 'Steering' },
  { id: 'rudderStbd', label: 'Rudder to starboard', group: 'Steering' },
  { id: 'toggleActive', label: 'Toggle active throttles', group: 'Engines' },
  { id: 'bothAhead', label: 'Both throttles ahead', group: 'Engines' },
  { id: 'bothAstern', label: 'Both throttles astern', group: 'Engines' },
  { id: 'portAhead', label: 'Port throttle ahead', group: 'Engines' },
  { id: 'portAstern', label: 'Port throttle astern', group: 'Engines' },
  { id: 'stbdAhead', label: 'Starboard throttle ahead', group: 'Engines' },
  { id: 'stbdAstern', label: 'Starboard throttle astern', group: 'Engines' },
  { id: 'sheetIn', label: 'Sheet in the main', group: 'Sails' },
  { id: 'sheetOut', label: 'Ease the main', group: 'Sails' },
  { id: 'halyardUp', label: 'Hoist the main', group: 'Sails' },
  { id: 'halyardDown', label: 'Drop the main', group: 'Sails' },
  { id: 'jibOut', label: 'Unfurl the jib', group: 'Sails' },
  { id: 'jibIn', label: 'Furl the jib', group: 'Sails' },
  { id: 'spinOut', label: 'Hoist the spinnaker', group: 'Sails' },
  { id: 'spinIn', label: 'Douse the spinnaker', group: 'Sails' },
  { id: 'jibPortHaul', label: 'Haul the port sheet or guy', group: 'Sails' },
  { id: 'jibPortEase', label: 'Ease the port sheet or guy', group: 'Sails' },
  { id: 'jibStbdHaul', label: 'Haul the starboard sheet or guy', group: 'Sails' },
  { id: 'jibStbdEase', label: 'Ease the starboard sheet or guy', group: 'Sails' },
] as const

export type ActionId = (typeof ACTIONS)[number]['id']

const ACTION_IDS = new Set<string>(ACTIONS.map((action) => action.id))

export function isActionId(value: string): value is ActionId {
  return ACTION_IDS.has(value)
}

/** Shared controls run in both modes. Engine and sailing controls each have their own binding. */
export type BindingScope = 'shared' | HelmMode

export function scopeOf(id: ActionId): BindingScope {
  const group = ACTIONS.find((action) => action.id === id)!.group
  if (group === 'Engines') return 'engine'
  if (group === 'Sails') return 'sailing'
  return 'shared'
}

/** Functions to program for one mode. Shared rows are in both lists. */
export function actionsFor(mode: HelmMode, single = false) {
  return ACTIONS.filter((action) => {
    if (single && (action.group === 'Mode' || action.id === 'bothAhead' || action.id === 'bothAstern' || action.id === 'portAhead' || action.id === 'portAstern')) return false
    const scope = scopeOf(action.id)
    return scope === 'shared' || scope === mode
  })
}

/** Stick travel inside this is "let go". Past it, the amount is how hard it is pushed. */
export const DEADZONE = 0.18
/** How far a stick must move before the setup screen accepts it. */
export const CAPTURE_THRESHOLD = 0.62

export interface PadSample {
  id: string
  index: number
  /** "" when the browser has not remapped the pad to the standard layout. */
  mapping: string
  buttons: number[]
  axes: number[]
}

export function samePads(a: readonly PadSample[], b: readonly PadSample[]) {
  return a.length === b.length && a.every((pad, i) =>
    pad.id === b[i].id && pad.index === b[i].index && pad.mapping === b[i].mapping)
}

export function deflection(raw: number, sign: 1 | -1, dead = DEADZONE) {
  if (!Number.isFinite(raw)) return 0
  const pressed = raw * sign
  if (pressed <= dead) return 0
  return Math.min(1, (pressed - dead) / (1 - dead))
}

/** Full lever position from a stick, −1 to +1, with a small stop at the centre. */
export function axisLever(raw: number, sign: 1 | -1) {
  if (!Number.isFinite(raw)) return 0
  const pressed = raw * sign
  const dead = 0.12
  const mag = Math.abs(pressed)
  if (mag <= dead) return 0
  const shaped = Math.min(1, (mag - dead) / (1 - dead))
  return Math.sign(pressed) * shaped
}

const BUTTON_DEADZONE = 0.08

/** Suppress only the inputs still held when leaving setup or changing
 * helms. Samples are fresh, mutable copies of the browser's gamepads. */
export function heldInputFilter(initial: PadSample[]) {
  const held: { pad: PadSample; source: 'buttons' | 'axes'; index: number; sign: number; dead: number }[] = []
  for (const pad of initial) {
    for (const source of ['buttons', 'axes'] as const) {
      const dead = source === 'buttons' ? BUTTON_DEADZONE : DEADZONE
      pad[source].forEach((value, index) => {
        if (Math.abs(value) > dead) held.push({ pad, source, index, sign: Math.sign(value), dead })
      })
    }
  }
  return (pads: PadSample[]) => {
    for (let i = held.length - 1; i >= 0; i--) {
      const { pad, source, index, sign, dead } = held[i]
      const current = pads.find(p => p.index === pad.index && p.id === pad.id)
      if (current && current[source][index] * sign > dead) current[source][index] = 0
      else held.splice(i, 1)
    }
  }
}

export function bindingValue(binding: Binding, pad: PadSample) {
  if (binding.source === 'button') return deflection(pad.buttons[binding.index] ?? 0, 1, BUTTON_DEADZONE)
  return deflection(pad.axes[binding.index] ?? 0, binding.sign)
}

/**
 * Nudge a lever and leave it. `input` is −1..1; its size is how fast the lever moves.
 * Zero input, which is a released stick, does not pull the lever back.
 */
export function rateStep(value: number, input: number, rate: number, dt: number, min: number, max: number) {
  if (input === 0 || !(dt > 0)) return value
  return Math.min(max, Math.max(min, value + input * rate * dt))
}

/**
 * Ease a partial stick command. 1 would leave it linear. Full travel stays
 * at 1, so a hard push and a button held all the way still swing the wheel
 * at the full rate. The middle is where a fine helm correction lives, and
 * the curve is steep enough that a small stick movement is not a hard turn.
 */
export const STEER_CURVE = 1.8

export function steerResponse(input: number) {
  const mag = Math.min(1, Math.abs(input))
  if (!(mag > 0)) return 0
  return Math.sign(input) * mag ** STEER_CURVE
}

export function sameBinding(a: Binding, b: Binding) {
  return a.padId === b.padId && a.source === b.source && a.index === b.index && a.sign === b.sign
}

export function isBinding(value: unknown): value is Binding {
  if (!value || typeof value !== 'object') return false
  const binding = value as Partial<Binding>
  return typeof binding.padId === 'string'
    && (binding.source === 'button' || binding.source === 'axis')
    && typeof binding.index === 'number'
    && Number.isInteger(binding.index)
    && binding.index >= 0
    && (binding.sign === 1 || binding.sign === -1)
}

/**
 * A new press since the previous sample. A stick that is already held does not count,
 * so advancing to the next function does not immediately bind the same push.
 */
export function captureInput(prev: PadSample | null, next: PadSample): Binding | null {
  if (!prev || prev.id !== next.id) return null
  let best: { mag: number; binding: Binding } | null = null
  const buttons = Math.max(prev.buttons.length, next.buttons.length)
  for (let index = 0; index < buttons; index++) {
    const before = prev.buttons[index] ?? 0
    const after = next.buttons[index] ?? 0
    if (before < 0.5 && after >= 0.5 && (!best || after > best.mag)) {
      best = { mag: after, binding: { padId: next.id, source: 'button', index, sign: 1 } }
    }
  }
  const axes = Math.max(prev.axes.length, next.axes.length)
  for (let index = 0; index < axes; index++) {
    const before = prev.axes[index] ?? 0
    const after = next.axes[index] ?? 0
    let sign: 1 | -1 | null = null
    if (after >= CAPTURE_THRESHOLD && before < CAPTURE_THRESHOLD) sign = 1
    else if (after <= -CAPTURE_THRESHOLD && before > -CAPTURE_THRESHOLD) sign = -1
    const mag = Math.abs(after)
    if (sign && (!best || mag > best.mag)) {
      best = { mag, binding: { padId: next.id, source: 'axis', index, sign } }
    }
  }
  return best?.binding ?? null
}

export function shortPadName(id: string) {
  const name = id.split('(')[0]?.trim()
  return name || 'Controller'
}

/**
 * Stable identity for a pad. Chrome and Firefox spell the same USB device differently,
 * and a browser update can insert "Vendor:" into an id that used to be just the name.
 */
function padKey(id: string) {
  const labeled = /vendor:\s*([0-9a-f]{4})[\s\S]*product:\s*([0-9a-f]{4})/i.exec(id)
  if (labeled) return `${labeled[1].toLowerCase()}:${labeled[2].toLowerCase()}`
  const dashed = /^([0-9a-f]{4})-([0-9a-f]{4})-/i.exec(id)
  if (dashed) return `${dashed[1].toLowerCase()}:${dashed[2].toLowerCase()}`
  return shortPadName(id).toLowerCase()
}

/**
 * The pad a saved control belongs to. An exact id wins. Otherwise the same USB
 * device, even when the browser rewrote the id. One controller plugged in still
 * runs the saved map, so a USB pad does not go dead after that rewrite.
 */
function only(pads: readonly PadSample[]) {
  return pads.length === 1 ? pads[0] : null
}

export function padFor(binding: Binding, pads: readonly PadSample[]) {
  const exact = pads.find((pad) => pad.id === binding.padId)
  if (exact) return exact
  const key = padKey(binding.padId)
  const same = pads.filter((pad) => padKey(pad.id) === key)
  const byDevice = only(same) ?? same.find((pad) => pad.mapping === 'standard')
  if (byDevice) return byDevice
  const name = shortPadName(binding.padId).toLowerCase()
  const named = pads.filter((pad) => shortPadName(pad.id).toLowerCase() === name)
  const byName = only(named)
  if (byName) return byName
  return only(pads) ?? only(pads.filter((pad) => pad.mapping === 'standard'))
}
