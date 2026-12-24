import { useEffect, useSyncExternalStore } from 'react'
import { driveCamera } from '../scene/cameraDrive'
import { controlDrag, getHelm, isTypingTarget, toggleHeadingHold, updateHelm, type Helm, type HelmMode } from '../scene/boat/helm'
import { ferryStickPatch, podDrag, updatePods, type StickMemory } from '../scene/boat/pods'
import { profileFor } from './expeditionBindings'
import { driveExpedition } from '../scene/boat/expeditionControls'
import { expedition, getVessel, type ExpeditionKind } from '../scene/boat/vessel'
import {
  actionsFor,
  axisLever,
  bindingValue,
  captureInput,
  heldInputFilter,
  isActionId,
  isBinding,
  padFor,
  rateStep,
  sameBinding,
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
  type LayoutChoice,
  type LayoutId,
} from './layouts'

const STORAGE_KEY = 'sailing.controller'

type BindingMap = Partial<Record<ActionId, Binding>>

interface BindingSets {
  shared: BindingMap
  engine: BindingMap
  sailing: BindingMap
}

interface SavedController {
  activeThrottles: boolean
  helmMode: HelmMode
  bindings: BindingSets
  layout: LayoutChoice
}

interface StoredController extends SavedController {
  /** Set once the sailor has used the active-throttles checkbox. */
  throttlesSet?: boolean
}

export interface ControllerState extends SavedController {
  listening: ActionId | null
  pads: PadSample[]
}

function emptyBindings(): BindingSets {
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
function bindingsFrom(stored: unknown): BindingSets {
  if (stored && typeof stored === 'object' && 'shared' in stored && 'engine' in stored && 'sailing' in stored) {
    const sets = stored as Partial<BindingSets>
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

function hasAny(bindings: BindingSets) {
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

let state: ControllerState = { ...loadSaved(), listening: null, pads: [] }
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
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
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

export function setListening(id: ActionId | null) {
  if (state.listening === id) return
  replace({ listening: id }, false)
}

export function setActiveThrottles(on: boolean) {
  if (state.activeThrottles === on && throttlesChosen) return
  throttlesChosen = true
  replace({ activeThrottles: on }, true)
}

export function setHelmMode(mode: HelmMode) {
  if (state.helmMode === mode) return
  let listening = state.listening
  if (listening && scopeOf(listening) !== 'shared' && scopeOf(listening) !== mode) {
    const list = actionsFor(mode)
    listening = list.find((action) => scopeOf(action.id) === mode && !state.bindings[mode][action.id])?.id
      ?? list.find((action) => scopeOf(action.id) === mode)?.id
      ?? list[0].id
  }
  replace({ helmMode: mode, listening }, true)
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
  const bindings: BindingSets = {
    shared: withoutControl(state.bindings.shared, binding),
    engine: scope === 'sailing' ? state.bindings.engine : withoutControl(state.bindings.engine, binding),
    sailing: scope === 'engine' ? state.bindings.sailing : withoutControl(state.bindings.sailing, binding),
  }
  bindings[scope] = { ...bindings[scope], [id]: binding }
  const single = getVessel() === 'motor'
  const list = actionsFor(single ? 'engine' : state.helmMode, single)
  const index = list.findIndex((action) => action.id === id)
  const next = list[index + 1]?.id ?? id
  replace({ bindings, layout: 'custom', listening: state.listening === id ? next : state.listening }, true)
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
  if (padsChanged(pads)) patch.pads = pads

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

function padsChanged(next: PadSample[]) {
  if (next.length !== state.pads.length) return true
  return next.some((pad, index) => pad.id !== state.pads[index]?.id || pad.index !== state.pads[index]?.index)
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
 * Active throttles copy the stick. The ahead binding's axis is the lever:
 * the end captured for "ahead" is full ahead, and the other end is full astern.
 * Buttons have no position, so those throttles keep nudging instead.
 */
function activeLever(ahead: ActionId, astern: ActionId, pads: readonly PadSample[]) {
  const aheadBinding = state.bindings.engine[ahead]
  if (aheadBinding?.source === 'axis') {
    const pad = padForBinding(aheadBinding, pads)
    if (!pad) return null
    return axisLever(pad.axes[aheadBinding.index] ?? 0, aheadBinding.sign)
  }
  const asternBinding = state.bindings.engine[astern]
  if (asternBinding?.source === 'axis') {
    const pad = padForBinding(asternBinding, pads)
    if (!pad) return null
    return -axisLever(pad.axes[asternBinding.index] ?? 0, asternBinding.sign)
  }
  return null
}

const dragName = {
  port: () => controlDrag('port'),
  starboard: () => controlDrag('starboard'),
  rudder: () => controlDrag('rudder'),
  sheet: () => controlDrag('sheet'),
  halyard: () => controlDrag('halyard'),
  jib: () => controlDrag('jib'),
  spin: () => controlDrag('spin'),
  jibPort: () => controlDrag('jibPort'),
  jibStarboard: () => controlDrag('jibStarboard'),
}

const RATE = {
  throttle: 0.9,
  rudder: 0.88,
  sheet: 0.45,
  furler: 0.45,
}

/** True on the frame a bound control crosses into a press. Holding it does not repeat. */
function rising(id: ActionId, pads: readonly PadSample[], prev: Map<ActionId, number>) {
  const value = readAction(id, pads)
  const was = prev.get(id) ?? 0
  prev.set(id, value)
  return was < 0.5 && value >= 0.5
}

const stickMemory: StickMemory = { bow: false, stern: false }

/** The pad the sailor's map is on, or the only standard pad that is plugged in. */
function drivingPad(pads: readonly PadSample[]) {
  const bound = Object.values(state.bindings.shared).find((binding) => binding)
  if (bound) {
    const pad = padForBinding(bound, pads)
    if (pad) return pad
  }
  return pads.find((pad) => pad.mapping === 'standard') ?? (pads.length === 1 ? pads[0] : undefined)
}

/**
 * Left stick drives the bow lever, right stick the stern. Active throttles
 * make a stick position the lever. Off, the stick walks the lever and leaves
 * it. Camera buttons still look around. The sailboat's wheel, levers, and
 * sheets are left alone.
 */
function applyFerryPods(pads: readonly PadSample[], dt: number) {
  const pad = drivingPad(pads)
  if (!pad) {
    if (stickMemory.bow || stickMemory.stern) {
      updatePods({
        ...(stickMemory.bow ? { bowThrust: 0 } : null),
        ...(stickMemory.stern ? { sternThrust: 0 } : null),
      })
    }
    stickMemory.bow = false
    stickMemory.stern = false
    return
  }
  const patch = ferryStickPatch(
    pad.axes,
    stickMemory,
    { bow: podDrag('bow'), stern: podDrag('stern') },
    state.activeThrottles,
    dt,
  )
  if (patch.bowAz != null || patch.sternAz != null || patch.bowThrust != null || patch.sternThrust != null) {
    updatePods(patch)
  }
}

function applyLook(pads: readonly PadSample[], dt: number) {
  driveCamera(id => readAction(id, pads), dt)
}

function apply(pads: readonly PadSample[], dt: number) {
  if (getVessel() === 'ferry') {
    applyFerryPods(pads, dt)
    applyLook(pads, dt)
    return
  }
  const helm = getHelm()
  const patch: Partial<Helm> = {}
  const single = getVessel() === 'motor'
  const mode = single ? 'engine' : state.helmMode
  const active = state.activeThrottles && mode === 'engine'

  const lever = (
    current: number,
    ahead: ActionId,
    astern: ActionId,
    rate: number,
    drag: keyof typeof dragName,
    min: number,
    max: number,
    position: number | null,
    shape?: (input: number) => number,
  ) => {
    if (dragName[drag]()) return current
    if (position != null) return position
    const input = readAction(ahead, pads) - readAction(astern, pads)
    return rateStep(current, shape ? shape(input) : input, rate, dt, min, max)
  }

  // The rudder is shared, so the wheel still steers after the mode button.
  // A partial stick is eased (STEER_CURVE), and the wheel rate sits under the
  // other levers, so a nudge is a small helm change. A full push, and a
  // button held down, still turn the wheel at RATE.rudder.
  patch.rudder = lever(helm.rudder, 'rudderStbd', 'rudderPort', RATE.rudder, 'rudder', -1, 1, null, steerResponse)
  if (mode === 'engine') {
    const portPosition = active ? activeLever('portAhead', 'portAstern', pads) : null
    const stbdPosition = active ? activeLever('stbdAhead', 'stbdAstern', pads) : null
    if (!single) patch.port = lever(helm.port, 'portAhead', 'portAstern', RATE.throttle, 'port', -1, 1, portPosition)
    patch.starboard = lever(helm.starboard, 'stbdAhead', 'stbdAstern', RATE.throttle, 'starboard', -1, 1, stbdPosition)
  } else {
    patch.sheet = lever(helm.sheet, 'sheetOut', 'sheetIn', RATE.sheet, 'sheet', 0, 1, null)
    patch.halyard = lever(helm.halyard, 'halyardUp', 'halyardDown', RATE.furler, 'halyard', 0, 1, null)
    patch.jib = lever(helm.jib, 'jibOut', 'jibIn', RATE.furler, 'jib', 0, 1, null)
    patch.spin = lever(helm.spin, 'spinOut', 'spinIn', RATE.furler, 'spin', 0, 1, null)
    patch.jibPort = lever(helm.jibPort, 'jibPortHaul', 'jibPortEase', RATE.sheet, 'jibPort', 0, 1, null)
    patch.jibStarboard = lever(helm.jibStarboard, 'jibStbdHaul', 'jibStbdEase', RATE.sheet, 'jibStarboard', 0, 1, null)
  }
  updateHelm(patch)
  applyLook(pads, dt)
}

/** Run one sample. `held` remembers the last button values so a hold does not repeat. */
export function driveController(pads: readonly PadSample[], dt: number, held: Map<ActionId, number>, keys?: ReadonlySet<string>) {
  const kind = getVessel()
  if (expedition(kind)) {
    driveExpedition(kind, pads, dt, keys)
    return
  }
  const activeEdge = rising('toggleActive', pads, held)
  const helmEdge = rising('toggleHelm', pads, held)
  const holdEdge = rising('toggleHeadingHold', pads, held)
  if (getVessel() !== 'sail') {
    if (activeEdge) setActiveThrottles(!state.activeThrottles)
  } else {
    if (holdEdge) toggleHeadingHold()
    if (helmEdge) setHelmMode(state.helmMode === 'engine' ? 'sailing' : 'engine')
    if (state.helmMode === 'engine' && activeEdge) setActiveThrottles(!state.activeThrottles)
  }
  apply(pads, dt)
}

/** Poll pads. While a function is selected, the next press binds it and moves on. */
export function useControllerLoop(helm?: ExpeditionKind, paused = false) {
  useEffect(() => {
    if (paused) return
    const keys = new Set<string>()
    const mapped = new Set(helm ? Object.values(profileFor(helm).key) : [])
    const filterHeld = helm ? heldInputFilter(readPads()) : null
    const seen = new Map<number, PadSample>()
    const held = new Map<ActionId, number>()
    let last = performance.now()
    let raf = 0

    const samplePads = () => {
      try {
        const pads = readPads()
        filterHeld?.(pads)
        return pads
      } catch {
        return []
      }
    }

    const stop = () => {
      if (!raf) return
      cancelAnimationFrame(raf)
      raf = 0
    }

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
      last = now
      const pads = samplePads()
      if (!helm && padsChanged(pads)) setConnectedPads(pads)

      const listening = helm ? null : state.listening
      if (pads.length === 0 && !listening && keys.size === 0) {
        if (helm) driveExpedition(helm, [], dt)
        seen.clear()
        raf = 0
        return
      }
      raf = requestAnimationFrame(tick)

      if (listening) {
        for (const pad of pads) {
          const hit = captureInput(seen.get(pad.index) ?? null, pad)
          seen.set(pad.index, pad)
          if (hit && state.listening === listening) {
            bindAction(listening, hit)
            break
          }
        }
        // Sample the new bindings so the press that assigned a toggle is swallowed.
        rising('toggleActive', pads, held)
        rising('toggleHelm', pads, held)
        rising('toggleHeadingHold', pads, held)
        for (const index of seen.keys()) {
          if (!pads.some((pad) => pad.index === index)) seen.delete(index)
        }
        return
      }
      seen.clear()
      driveController(pads, dt, held, keys)
    }

    const wake = () => {
      if (raf) return
      last = performance.now()
      raf = requestAnimationFrame(tick)
    }

    const keyDown = (event: KeyboardEvent) => {
      if (!helm || event.defaultPrevented || event.metaKey || event.altKey || event.ctrlKey ||
        !mapped.has(event.code) || isTypingTarget(event)) return
      event.preventDefault()
      if (event.repeat) return
      keys.add(event.code)
      // A quick tap can begin and end between render frames.
      driveExpedition(helm, samplePads(), 0, keys)
      wake()
    }
    const keyUp = (event: KeyboardEvent) => {
      if (helm && keys.delete(event.code)) driveExpedition(helm, samplePads(), 0, keys)
    }
    const release = () => {
      keys.clear()
      if (helm) driveExpedition(helm, [], 0)
    }
    if (helm) {
      window.addEventListener('keydown', keyDown)
      window.addEventListener('keyup', keyUp)
      window.addEventListener('blur', release)
    }

    const probe = () => {
      const pads = samplePads()
      if (!helm && padsChanged(pads)) setConnectedPads(pads)
      if (pads.length > 0 || state.listening) wake()
    }

    const onStateChange = () => {
      if (state.listening) wake()
    }
    listeners.add(onStateChange)
    // A listener keeps the browser sampling a pad that was already in the USB port;
    // a slow idle probe catches pads that appear only after their first press without spinning 60 Hz rAF.
    window.addEventListener('gamepadconnected', probe)
    window.addEventListener('gamepaddisconnected', probe)
    probe()
    const idleProbe = setInterval(() => {
      if (!raf) probe()
    }, 500)
    return () => {
      stop()
      release()
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', release)
      clearInterval(idleProbe)
      listeners.delete(onStateChange)
      window.removeEventListener('gamepadconnected', probe)
      window.removeEventListener('gamepaddisconnected', probe)
    }
  }, [helm, paused])
}
