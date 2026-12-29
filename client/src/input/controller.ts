import { useEffect, useSyncExternalStore } from 'react'
import { driveCamera } from '../scene/cameraDrive'
import { controlDrag, getHelm, isTypingTarget, NEUTRAL_RELEASE, nudge, RUDDER_RELEASE, toggleHeadingHold, updateHelm, type Helm, type HelmMode } from '../scene/boat/helm'
import { ferryStickPatch, podDrag, updatePods, type StickMemory } from '../scene/boat/pods'
import { initializeFerryProfile, profileFor, readProfileInputs } from './vesselProfiles'
import { wheelKeyActions, type WheelKind } from './wheelKeys'
import { driveExpedition } from '../scene/boat/expeditionControls'
import { expedition, getVessel, type VesselKind } from '../scene/boat/vessel'
import {
  axisLever,
  bindingValue,
  heldInputFilter,
  isActionId,
  isBinding,
  padFor,
  rateStep,
  sameBinding,
  samePads,
  scopeOf,
  steerResponse,
  type ActionId,
  type Binding,
  type PadSample,
} from './gamepad'
import {
  autoBindings,
  bindingsFor,
  choosePad,
  DEFAULT_PAD_ID,
  defaultBindings,
  isLayoutId,
  layoutFromSaved,
  padForLayout,
  presetPadId,
  retargetLayout,
  sameBindingSets,
  type LayoutBindings,
  type LayoutChoice,
  type LayoutId,
} from './layouts'

const STORAGE_KEY = 'sailing.controller'

type BindingMap = Partial<Record<ActionId, Binding>>

interface SavedController {
  activeThrottles: boolean
  helmMode: HelmMode
  bindings: LayoutBindings
  layout: LayoutChoice
}

interface StoredController extends SavedController {
  /** Set once the sailor has used the active-throttles checkbox. */
  throttlesSet?: boolean
}

export interface ControllerState extends SavedController {
  pads: PadSample[]
}

function emptyBindings(): LayoutBindings {
  return { shared: {}, engine: {}, sailing: {} }
}

function pickBindings(stored: unknown): BindingMap {
  const bindings: BindingMap = {}
  if (!stored || typeof stored !== 'object') return bindings
  for (const [id, binding] of Object.entries(stored)) {
    if (isActionId(id) && isBinding(binding)) bindings[id] = binding
  }
  return bindings
}

/** Older saves kept one flat map. Shared controls stay shared; the rest land in their mode. */
function bindingsFrom(stored: unknown): LayoutBindings {
  if (stored && typeof stored === 'object' && 'shared' in stored && 'engine' in stored && 'sailing' in stored) {
    const sets = stored as Partial<LayoutBindings>
    return {
      shared: pickBindings(sets.shared),
      engine: pickBindings(sets.engine),
      sailing: pickBindings(sets.sailing),
    }
  }
  const flat = pickBindings(stored)
  const sets = emptyBindings()
  for (const [id, binding] of Object.entries(flat) as [ActionId, Binding][]) {
    sets[scopeOf(id)][id] = binding
  }
  return sets
}

function hasAny(bindings: LayoutBindings) {
  return Object.keys(bindings.shared).length > 0
    || Object.keys(bindings.engine).length > 0
    || Object.keys(bindings.sailing).length > 0
}

function emptySaved(): SavedController {
  throttlesChosen = true
  return {
    activeThrottles: true,
    helmMode: 'engine',
    bindings: defaultBindings(DEFAULT_PAD_ID),
    layout: 'default',
  }
}

function writeFresh(saved: SavedController) {
  try {
    const stored: StoredController = { ...saved, throttlesSet: true }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
  } catch {
    // Private mode still plays. The next visit starts from the same default.
  }
}

/** True after the checkbox is used, or when a saved map was already the sailor's own. */
let throttlesChosen = false

function loadSaved(): SavedController {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      const fresh = emptySaved()
      writeFresh(fresh)
      return fresh
    }
    const parsed = JSON.parse(raw) as Partial<StoredController>
    const helmMode = parsed.helmMode === 'sailing' ? 'sailing' : 'engine'
    let bindings = bindingsFrom(parsed.bindings)
    const layout = layoutFromSaved(parsed.layout, bindings)
    if (layout === 'default' && !hasAny(bindings)) bindings = defaultBindings(DEFAULT_PAD_ID)
    // Named presets are stored in full. Upgrade the previous preset only,
    // leaving custom maps (including an intentionally empty row) untouched.
    const padId = bindings.shared.toggleHelm?.padId
    if (layout !== 'custom' && padId && !bindings.shared.toggleHeadingHold) {
      const preset = defaultBindings(padId)
      const upgraded = {
        ...bindings,
        shared: { ...bindings.shared, toggleHeadingHold: preset.shared.toggleHeadingHold },
      }
      if (sameBindingSets(upgraded, preset)) bindings = preset
    }
    throttlesChosen = parsed.throttlesSet === true || layout === 'custom' || layout === 'default'
    return { activeThrottles: parsed.activeThrottles === true, helmMode, bindings, layout }
  } catch {
    return emptySaved()
  }
}

let state: ControllerState = { ...loadSaved(), pads: [] }
initializeFerryProfile(state.bindings)
const listeners = new Set<() => void>()

function commit(next: ControllerState, persist: boolean) {
  state = next
  if (persist) {
    const saved: StoredController = {
      activeThrottles: next.activeThrottles,
      helmMode: next.helmMode,
      bindings: next.bindings,
      layout: next.layout,
    }
    if (throttlesChosen) saved.throttlesSet = true
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)) } catch { /* Keep session edits. */ }
  }
  listeners.forEach((listener) => listener())
}

function replace(patch: Partial<ControllerState>, persist: boolean) {
  commit({ ...state, ...patch }, persist)
}

export function getController(): ControllerState {
  return state
}

export function useController(): ControllerState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => state,
  )
}

export function setActiveThrottles(on: boolean) {
  if (state.activeThrottles === on && throttlesChosen) return
  throttlesChosen = true
  replace({ activeThrottles: on }, true)
}

export function setHelmMode(mode: HelmMode) {
  if (state.helmMode === mode) return
  replace({ helmMode: mode }, true)
}

export function clearBinding(id: ActionId) {
  const scope = scopeOf(id)
  if (!state.bindings[scope][id]) return
  const bucket = { ...state.bindings[scope] }
  delete bucket[id]
  replace({ bindings: { ...state.bindings, [scope]: bucket }, layout: 'custom' }, true)
}

function withoutControl(bucket: BindingMap, binding: Binding) {
  const next = { ...bucket }
  for (const key of Object.keys(next) as ActionId[]) {
    const existing = next[key]
    if (existing && sameBinding(existing, binding)) delete next[key]
  }
  return next
}

/**
 * Assign a control. It can run one engine function and one sailing function.
 * A shared control (mode switch, camera, rudder) is the same button in both modes,
 * so it is cleared from either mode's list.
 */
export function bindAction(id: ActionId, binding: Binding) {
  const scope = scopeOf(id)
  const bindings: LayoutBindings = {
    shared: withoutControl(state.bindings.shared, binding),
    engine: scope === 'sailing' ? state.bindings.engine : withoutControl(state.bindings.engine, binding),
    sailing: scope === 'engine' ? state.bindings.sailing : withoutControl(state.bindings.sailing, binding),
  }
  bindings[scope] = { ...bindings[scope], [id]: binding }
  replace({ bindings, layout: 'custom' }, true)
}

/**
 * Replace the map with one controller's defaults, including active throttles.
 * Editing a row afterwards keeps the sailor's version.
 */
export function applyLayout(id: LayoutId) {
  const pad = padForLayout(id, state.pads)
  replace({
    layout: id,
    activeThrottles: true,
    bindings: bindingsFor(id, pad?.id ?? presetPadId(id)),
  }, true)
}

/**
 * Put back the universal standard map. The helm mode stays where the sailor
 * left it. Active throttles come back on, which is part of that map.
 */
export function restoreDefaultLayout() {
  const pad = choosePad(state.pads)
  const bindings = defaultBindings(pad?.id ?? DEFAULT_PAD_ID)
  if (state.layout === 'default' && state.activeThrottles && sameBindingSets(state.bindings, bindings)) return
  throttlesChosen = true
  replace({
    layout: 'default',
    activeThrottles: true,
    bindings,
  }, true)
}

/** Drop a chosen or edited map and follow the pad that is plugged in. */
export function followConnectedController() {
  const applied = autoBindings(state.pads)
  replace({
    layout: 'auto',
    activeThrottles: true,
    bindings: applied ?? emptyBindings(),
  }, true)
}

/**
 * The poll reports the pads it just read. A default or automatic map follows
 * a standard pad: the same positions, pointed at whoever is plugged in.
 * Plugging a pad back in does not change helm mode or the throttle switch.
 * A layout the sailor picked keeps its buttons and moves onto that pad.
 */
export function setConnectedPads(pads: PadSample[]) {
  const patch: Partial<ControllerState> = {}
  if (!samePads(pads, state.pads)) patch.pads = pads

  if (state.layout === 'auto' || state.layout === 'default') {
    const applied = autoBindings(pads)
    if (applied && !sameBindingSets(state.bindings, applied)) {
      patch.bindings = applied
      if (state.layout === 'auto' && !throttlesChosen && !state.activeThrottles) patch.activeThrottles = true
    }
  } else if (isLayoutId(state.layout)) {
    const stamped = retargetLayout(state.layout, state.bindings, pads)
    if (stamped && !sameBindingSets(state.bindings, stamped)) patch.bindings = stamped
  }

  if (!patch.pads && !patch.bindings && patch.activeThrottles === undefined) return
  replace(patch, patch.bindings != null || patch.activeThrottles !== undefined)
}

function buttonValues(buttons: ArrayLike<GamepadButton> | null | undefined) {
  const values: number[] = []
  if (!buttons) return values
  for (let i = 0; i < buttons.length; i++) values.push(buttons[i]?.value ?? 0)
  return values
}

function axisValues(axes: ArrayLike<number> | null | undefined) {
  const values: number[] = []
  if (!axes) return values
  for (let i = 0; i < axes.length; i++) {
    const value = axes[i]
    values.push(typeof value === 'number' && Number.isFinite(value) ? value : 0)
  }
  return values
}

/**
 * Indexed on purpose. Chrome's older GamepadList is not iterable and its button
 * list has no map, and a throw here used to be discarded, so the USB pad vanished.
 */
export function readPads(): PadSample[] {
  let list: ArrayLike<Gamepad | null> | null = null
  try {
    list = navigator.getGamepads?.() ?? null
  } catch {
    return []
  }
  if (!list) return []
  const pads: PadSample[] = []
  for (let i = 0; i < list.length; i++) {
    const pad = list[i]
    if (!pad || pad.connected === false) continue
    try {
      pads.push({
        id: pad.id || `Controller ${pad.index + 1}`,
        index: pad.index,
        mapping: pad.mapping || '',
        buttons: buttonValues(pad.buttons),
        axes: axisValues(pad.axes),
      })
    } catch {
      // One slot can fail as the device drops. The pad in the next slot still counts.
    }
  }
  return pads
}

/**
 * A preset map is not a real device. It drives a standard pad only, so a
 * generic joystick is not given Xbox indexes by being the only one plugged in.
 */
function padForBinding(binding: Binding, pads: readonly PadSample[]) {
  if (binding.padId.startsWith('preset:')) return choosePad(pads)
  return padFor(binding, pads)
}

function readAction(id: ActionId, pads: readonly PadSample[]) {
  const binding = state.bindings[scopeOf(id)][id]
  if (!binding) return 0
  const pad = padForBinding(binding, pads)
  if (!pad) return 0
  return bindingValue(binding, pad)
}

/**
 * Active throttles and motorboat steering copy the stick. The ahead binding's axis is the lever:
 * the end captured for "ahead" is full ahead, and the other end is full astern.
 * Buttons have no position, so those throttles keep nudging instead.
 */
function activeLever(ahead: ActionId, astern: ActionId, pads: readonly PadSample[]) {
  const aheadBinding = state.bindings[scopeOf(ahead)][ahead]
  if (aheadBinding?.source === 'axis') {
    const pad = padForBinding(aheadBinding, pads)
    if (!pad) return null
    return axisLever(pad.axes[aheadBinding.index] ?? 0, aheadBinding.sign)
  }
  const asternBinding = state.bindings[scopeOf(astern)][astern]
  if (asternBinding?.source === 'axis') {
    const pad = padForBinding(asternBinding, pads)
    if (!pad) return null
    return -axisLever(pad.axes[asternBinding.index] ?? 0, asternBinding.sign)
  }
  return null
}

const RATE = {
  throttle: 0.9,
  rudder: 0.88,
  sheet: 0.45,
  furler: 0.45,
}

/** True on the frame a bound control crosses into a press. Holding it does not repeat. */
function rising(value: number, id: ActionId, prev: Map<ActionId, number>) {
  const was = prev.get(id) ?? 0
  prev.set(id, value)
  return was < 0.5 && value >= 0.5
}

const stickMemory: StickMemory = { bow: false, stern: false }

function driveFerry(pads: readonly PadSample[], dt: number, held: Map<ActionId, number>, keys?: ReadonlySet<string>) {
  const read = readProfileInputs('ferry', pads, keys)
  if (rising(read('toggleActive'), 'toggleActive', held)) setActiveThrottles(!state.activeThrottles)
  const axes = [
    read('bowStbd', true) - read('bowPort', true), read('bowAstern', true) - read('bowAhead', true),
    read('sternStbd', true) - read('sternPort', true), read('sternAstern', true) - read('sternAhead', true),
  ]
  const patch = ferryStickPatch(
    axes,
    stickMemory,
    { bow: podDrag('bow'), stern: podDrag('stern') },
    state.activeThrottles,
    dt,
  )
  if (patch.bowAz != null || patch.sternAz != null || patch.bowThrust != null || patch.sternThrust != null) {
    updatePods(patch)
  }
  driveCamera(read, dt)
}

function applyWheel(kind: WheelKind, pads: readonly PadSample[], dt: number, held: Map<ActionId, number>,
  keys: ReadonlySet<string> | undefined, keyboard: WheelKeyboard) {
  const pressed = new Set<ActionId>()
  if (keys?.size) {
    const byCode = wheelKeyActions(kind, state.helmMode)
    for (const code of keys) {
      const id = byCode.get(code)
      if (id) pressed.add(id)
    }
  }
  const read = (id: ActionId) => pressed.has(id) ? 1 : readAction(id, pads)
  const activeEdge = rising(read('toggleActive'), 'toggleActive', held)
  if (kind === 'sail') {
    if (rising(read('toggleHeadingHold'), 'toggleHeadingHold', held)) toggleHeadingHold()
    if (rising(read('toggleHelm'), 'toggleHelm', held)) setHelmMode(state.helmMode === 'engine' ? 'sailing' : 'engine')
  }
  const helm = getHelm()
  const patch: Partial<Helm> = {}
  const single = kind === 'motor'
  const mode = single ? 'engine' : state.helmMode
  if (mode === 'engine' && activeEdge) setActiveThrottles(!state.activeThrottles)
  const active = state.activeThrottles && mode === 'engine'

  const lever = (control: keyof Helm, ahead: ActionId, astern: ActionId, rate: number) => {
    if (controlDrag(control)) return helm[control]
    return rateStep(helm[control], read(ahead) - read(astern), rate, dt, 0, 1)
  }

  // Keys walk the wheel and throttles through a short neutral detent. Both
  // sticks and keys honor a lever currently held by touch.
  function axis(control: WheelAxis, ahead: ActionId, astern: ActionId) {
    let current = helm[control]
    if (controlDrag(control)) return current
    const engine = control !== 'rudder'
    const together = !single && engine && mode === 'engine'
    const combinedKeys = together ? Number(pressed.has('bothAhead')) - Number(pressed.has('bothAstern')) : 0
    const keyDelta = Number(pressed.has(ahead)) - Number(pressed.has(astern)) + combinedKeys
    if (keyDelta) {
      const step = nudge(current, keyDelta * (engine ? 0.85 : 1.05) * dt, keyboard.pause[control], performance.now())
      keyboard.pause[control] = step.heldUntil
      keyboard.moving.add(control)
      return step.value
    }
    if (keyboard.moving.delete(control) && Math.abs(current) <= (engine ? NEUTRAL_RELEASE : RUDDER_RELEASE)) current = 0
    if (engine && mode !== 'engine') return current
    const input = readAction(ahead, pads) - readAction(astern, pads)
    const both = together ? readAction('bothAhead', pads) - readAction('bothAstern', pads) : 0
    const direction = input > 0 ? ahead : astern
    const buttonPressed = input !== 0 && state.bindings[scopeOf(direction)][direction]?.source === 'button'
    if (active && (engine || single) && !both && !buttonPressed) {
      const position = activeLever(ahead, astern, pads)
      if (position != null) return position
    }
    if (!engine) return rateStep(current, steerResponse(input), RATE.rudder, dt, -1, 1)
    return rateStep(current, input + both, RATE.throttle, dt, -1, 1)
  }
  patch.rudder = axis('rudder', 'rudderStbd', 'rudderPort')
  if (!single) patch.port = axis('port', 'portAhead', 'portAstern')
  patch.starboard = axis('starboard', 'stbdAhead', 'stbdAstern')
  if (mode === 'sailing') {
    patch.sheet = lever('sheet', 'sheetOut', 'sheetIn', pressed.has('sheetIn') || pressed.has('sheetOut') ? 0.5 : RATE.sheet)
    patch.halyard = lever('halyard', 'halyardUp', 'halyardDown', RATE.furler)
    patch.jib = lever('jib', 'jibOut', 'jibIn', RATE.furler)
    patch.spin = lever('spin', 'spinOut', 'spinIn', RATE.furler)
    patch.jibPort = lever('jibPort', 'jibPortHaul', 'jibPortEase', RATE.sheet)
    patch.jibStarboard = lever('jibStarboard', 'jibStbdHaul', 'jibStbdEase', RATE.sheet)
  }
  updateHelm(patch)
  driveCamera(read, dt)
}

type WheelAxis = 'port' | 'starboard' | 'rudder'
function newWheelKeyboard() {
  return { pause: { port: 0, starboard: 0, rudder: 0 }, moving: new Set<WheelAxis>() }
}
type WheelKeyboard = ReturnType<typeof newWheelKeyboard>

export function driveController(pads: readonly PadSample[], dt: number, held: Map<ActionId, number>,
  keys?: ReadonlySet<string>, keyboard = newWheelKeyboard(), kind = getVessel()) {
  if (expedition(kind)) driveExpedition(kind, pads, dt, keys)
  else if (kind === 'ferry') driveFerry(pads, dt, held, keys)
  else applyWheel(kind, pads, dt, held, keys, keyboard)
}

export function useControllerLoop(kind: VesselKind, paused: boolean) {
  useEffect(() => {
    if (paused) return
    const keys = new Set<string>()
    const held = new Map<ActionId, number>()
    const keyboard = newWheelKeyboard()
    const wheel = kind === 'motor' || kind === 'sail'
    const mapped = wheel ? null : new Set(Object.values(profileFor(kind).key))
    const filterHeld = heldInputFilter(readPads())
    let last = performance.now()
    let raf = 0

    const sample = () => {
      const pads = readPads()
      filterHeld(pads)
      if (!expedition(kind) && !samePads(pads, state.pads)) setConnectedPads(pads)
      return pads
    }
    const drive = (pads: PadSample[], dt: number) => driveController(pads, dt, held, keys, keyboard, kind)
    const tick = (now: number) => {
      const pads = sample()
      drive(pads, Math.min(0.05, Math.max(0, (now - last) / 1000)))
      last = now
      raf = pads.length || keys.size ? requestAnimationFrame(tick) : 0
    }
    const wake = () => {
      if (raf) return
      last = performance.now()
      raf = requestAnimationFrame(tick)
    }
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.altKey || event.ctrlKey || isTypingTarget(event)) return
      const bindings = wheel ? wheelKeyActions(kind, state.helmMode) : mapped
      if (!bindings?.has(event.code)) return
      event.preventDefault()
      if (event.repeat) return
      keys.add(event.code)
      // A quick toggle can begin and end between render frames.
      drive(sample(), 0)
      wake()
    }
    const keyUp = (event: KeyboardEvent) => {
      if (keys.delete(event.code)) drive(sample(), 0)
    }
    const release = () => {
      keys.clear()
      drive([], 0)
    }
    const probe = () => {
      if (sample().length) wake()
    }
    window.addEventListener('keydown', keyDown)
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', release)
    window.addEventListener('gamepadconnected', probe)
    window.addEventListener('gamepaddisconnected', probe)
    probe()
    const idleProbe = setInterval(() => {
      if (!raf) probe()
    }, 500)
    return () => {
      cancelAnimationFrame(raf)
      release()
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', release)
      clearInterval(idleProbe)
      window.removeEventListener('gamepadconnected', probe)
      window.removeEventListener('gamepaddisconnected', probe)
    }
  }, [kind, paused])
}
