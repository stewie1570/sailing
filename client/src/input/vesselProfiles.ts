import type { ExpeditionKind } from '../scene/boat/vessel'
import { bindingValue, isBinding, padFor, sameBinding, type Binding, type PadSample } from './gamepad'
import { choosePad, DEFAULT_PAD_ID, defaultBindings, type LayoutBindings } from './layouts'

const axis = (index: number, sign: 1 | -1): Binding => ({ padId: DEFAULT_PAD_ID, source: 'axis', index, sign })
const button = (index: number): Binding => ({ padId: DEFAULT_PAD_ID, source: 'button', index, sign: 1 })

function action<T extends string>(id: T, group: string, label: string, key: string, pad?: Binding) {
  return { id, group, label, key, pad }
}

const camera = [
  action('zoomIn', 'Camera', 'Zoom in', 'Equal'),
  action('zoomOut', 'Camera', 'Zoom out', 'Minus'),
  action('lookPort', 'Camera', 'Look to port', 'KeyJ'),
  action('lookStbd', 'Camera', 'Look to starboard', 'KeyL'),
  action('lookUp', 'Camera', 'Look up', 'KeyI'),
  action('lookDown', 'Camera', 'Look down', 'KeyK'),
]

export type ProfileKind = ExpeditionKind | 'ferry'

const cameraDefaults = defaultBindings().shared

export const profileActions = {
  ferry: [
    action('bowAhead', 'Bow pod', 'Ahead', 'KeyW', axis(1, -1)),
    action('bowAstern', 'Bow pod', 'Astern', 'KeyS', axis(1, 1)),
    action('bowPort', 'Bow pod', 'To port', 'KeyA', axis(0, -1)),
    action('bowStbd', 'Bow pod', 'To starboard', 'KeyD', axis(0, 1)),
    action('sternAhead', 'Stern pod', 'Ahead', 'ArrowUp', axis(3, -1)),
    action('sternAstern', 'Stern pod', 'Astern', 'ArrowDown', axis(3, 1)),
    action('sternPort', 'Stern pod', 'To port', 'ArrowLeft', axis(2, -1)),
    action('sternStbd', 'Stern pod', 'To starboard', 'ArrowRight', axis(2, 1)),
    action('toggleActive', 'Pods', 'Toggle active throttles', 'KeyT', button(0)),
    ...camera.map(row => ({ ...row, pad: cameraDefaults[row.id] })),
  ],
  eclipse: [
    action('portAhead', 'Engines', 'Port throttle ahead', 'KeyQ', axis(1, -1)),
    action('portAstern', 'Engines', 'Port throttle astern', 'KeyA', axis(1, 1)),
    action('stbdAhead', 'Engines', 'Starboard throttle ahead', 'KeyE', axis(3, -1)),
    action('stbdAstern', 'Engines', 'Starboard throttle astern', 'KeyD', axis(3, 1)),
    action('stop', 'Engines', 'All stop', 'Space', button(0)),
    action('rudderPort', 'Steering', 'Rudder to port', 'ArrowLeft', axis(0, -1)),
    action('rudderStbd', 'Steering', 'Rudder to starboard', 'ArrowRight', axis(0, 1)),
    action('bowPort', 'Steering', 'Bow thrust to port', 'KeyZ', axis(2, -1)),
    action('bowStbd', 'Steering', 'Bow thrust to starboard', 'KeyX', axis(2, 1)),
    action('podAhead', 'Azipod', 'Pod ahead', 'KeyW', button(7)),
    action('podAstern', 'Azipod', 'Pod astern', 'KeyS', button(6)),
    action('podPort', 'Azipod', 'Rotate pod to port', 'KeyR', button(14)),
    action('podStbd', 'Azipod', 'Rotate pod to starboard', 'KeyT', button(15)),
    action('launch', 'Bridge', 'Launch Triton', 'KeyG'),
    action('outside', 'Bridge', 'Outside view', 'Digit1'),
    action('port', 'Bridge', 'Port wing', 'Digit2'),
    action('center', 'Bridge', 'Center view', 'Digit3'),
    action('starboard', 'Bridge', 'Starboard wing', 'Digit4'),
    ...camera,
  ],
  triton: [
    action('ahead', 'Maneuvering', 'Forward', 'ArrowUp', axis(1, -1)),
    action('reverse', 'Maneuvering', 'Reverse', 'ArrowDown', axis(1, 1)),
    action('turnPort', 'Maneuvering', 'Turn to port', 'ArrowLeft', axis(0, -1)),
    action('turnStbd', 'Maneuvering', 'Turn to starboard', 'ArrowRight', axis(0, 1)),
    action('ascend', 'Maneuvering', 'Ascend', 'KeyW', axis(3, -1)),
    action('descend', 'Maneuvering', 'Descend', 'KeyS', axis(3, 1)),
    action('slidePort', 'Maneuvering', 'Slide to port', 'KeyQ', axis(2, -1)),
    action('slideStbd', 'Maneuvering', 'Slide to starboard', 'KeyE', axis(2, 1)),
    action('neutral', 'Maneuvering', 'Center joysticks', 'Space'),
    action('flood', 'Ballast', 'Flood', 'KeyF', button(4)),
    action('hold', 'Ballast', 'Hold ballast', 'KeyH'),
    action('blow', 'Ballast', 'Blow', 'KeyB', button(5)),
    action('depth', 'Autopilot', 'Hold depth', 'KeyD', button(0)),
    action('course', 'Autopilot', 'Hold heading', 'KeyC', button(1)),
    ...camera,
  ],
}

export type ProfileAction = (typeof profileActions)[ProfileKind][number]['id']
export type InputType = 'key' | 'pad'
interface Profile {
  key: Partial<Record<ProfileAction, string>>
  pad: Partial<Record<ProfileAction, Binding>>
}

function defaults(kind: ProfileKind) {
  const profile: Profile = { key: {}, pad: {} }
  for (const { id, key, pad } of profileActions[kind]) {
    profile.key[id] = key
    if (pad) profile.pad[id] = pad
  }
  return profile
}

const storageKey = (kind: ProfileKind) => 'sailing.controller.' + kind

export function loadProfile(kind: ProfileKind) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(kind)) ?? 'null')
    if (saved?.key && saved?.pad) {
      const profile: Profile = { key: {}, pad: {} }
      for (const { id } of profileActions[kind]) {
        if (typeof saved.key[id] === 'string') profile.key[id] = saved.key[id]
        if (isBinding(saved.pad[id])) profile.pad[id] = saved.pad[id]
      }
      // Profiles saved before lateral thrust have no rows for it. Only
      // fill free inputs, preserving remaps and later explicit unbindings.
      if (kind === 'triton' && !saved.hasSlide) {
        for (const { id, key, pad } of profileActions.triton) {
          if (id !== 'slidePort' && id !== 'slideStbd') continue
          if (!profile.key[id] && !Object.values(profile.key).includes(key)) profile.key[id] = key
          if (pad && !profile.pad[id] && !Object.values(profile.pad).some(binding =>
            sameBinding(pad, { ...binding, padId: DEFAULT_PAD_ID }))) profile.pad[id] = pad
        }
      }
      return profile
    }
  } catch { /* Storage may be blocked. */ }
  return defaults(kind)
}

const profiles = { ferry: loadProfile('ferry'), eclipse: loadProfile('eclipse'), triton: loadProfile('triton') }

/** Until the ferry has its own save, carry over its former camera and mode bindings. */
export function initializeFerryProfile(bindings: LayoutBindings) {
  try {
    if (localStorage.getItem(storageKey('ferry'))) return
  } catch { /* Use the in-memory defaults. */ }
  const pad = { ...profiles.ferry.pad }
  const drivingPad = Object.values(bindings.shared).find(binding => binding)?.padId
  if (drivingPad && !drivingPad.startsWith('preset:')) {
    for (const { id, group } of profileActions.ferry) {
      const binding = pad[id]
      if (binding && (group === 'Bow pod' || group === 'Stern pod')) pad[id] = { ...binding, padId: drivingPad }
    }
  }
  for (const { id } of camera) {
    if (bindings.shared[id]) pad[id] = bindings.shared[id]
    else delete pad[id]
  }
  if (bindings.engine.toggleActive) pad.toggleActive = bindings.engine.toggleActive
  else delete pad.toggleActive
  profiles.ferry = { ...profiles.ferry, pad }
}

export function profileFor(kind: ProfileKind) {
  return profiles[kind]
}

function save(kind: ProfileKind, profile: Profile) {
  profiles[kind] = profile
  try {
    localStorage.setItem(storageKey(kind), JSON.stringify(kind === 'triton' ? { ...profile, hasSlide: true } : profile))
  } catch { /* Keep the assignments for this session. */ }
  return profile
}

export function restoreInputs(kind: ProfileKind, type: InputType) {
  return save(kind, { ...profiles[kind], [type]: defaults(kind)[type] })
}

/** Moving a control frees its previous row on this helm only. A default
 * stick direction and the same direction on a named pad also conflict. */
export function assignInput(kind: ProfileKind, id: ProfileAction, type: InputType, value?: string | Binding) {
  const old = profiles[kind]
  const next = { key: { ...old.key }, pad: { ...old.pad } }
  for (const row of profileActions[kind]) {
    if (typeof value === 'string' && next.key[row.id] === value) delete next.key[row.id]
    const binding = next.pad[row.id]
    if (binding && value && typeof value !== 'string' &&
      sameBinding(binding, binding.padId === DEFAULT_PAD_ID ? { ...value, padId: DEFAULT_PAD_ID } : value)) {
      delete next.pad[row.id]
    }
  }
  delete next[type][id]
  if (typeof value === 'string') next.key[id] = value
  else if (value) next.pad[id] = value
  return save(kind, next)
}

export function readProfileInputs(kind: ProfileKind, pads: readonly PadSample[], keys?: ReadonlySet<string>) {
  const profile = profiles[kind]
  const standard = choosePad(pads) ?? (pads.length === 1 ? pads[0] : null)
  return (id: ProfileAction, rawAxis = false) => {
    const code = profile.key[id]
    if (code && keys?.has(code)) return 1
    const binding = profile.pad[id]
    if (!binding || !pads.length) return 0
    const pad = binding.padId.startsWith('preset:') ? standard : padFor(binding, pads)
    if (!pad) return 0
    // The pod dome applies a radial dead zone after combining both axes.
    if (rawAxis && binding.source === 'axis') {
      return Math.max(0, (pad.axes[binding.index] ?? 0) * binding.sign)
    }
    return bindingValue(binding, pad)
  }
}
