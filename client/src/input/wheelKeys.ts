import { ACTIONS, actionsFor, scopeOf, type ActionId } from './gamepad'
import type { HelmMode } from '../scene/boat/helm'

export type WheelKind = 'motor' | 'sail'
type Keys = Partial<Record<ActionId, string>>

const independentThrottles = {
  portAhead: 'KeyQ', portAstern: 'KeyA', stbdAhead: 'KeyE', stbdAstern: 'KeyD',
} as const

function defaults(kind: WheelKind): Keys {
  const steering = { rudderPort: 'ArrowLeft', rudderStbd: 'ArrowRight' }
  if (kind === 'motor') return { ...steering, stbdAhead: 'ArrowUp', stbdAstern: 'ArrowDown' }
  return {
    ...steering, bothAhead: 'ArrowUp', bothAstern: 'ArrowDown',
    ...independentThrottles,
    sheetOut: 'ArrowUp', sheetIn: 'ArrowDown',
  }
}

const storageKey = (kind: WheelKind) => 'sailing.keyboard.' + kind

function load(kind: WheelKind): Keys {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(kind)) ?? 'null')
    if (saved && typeof saved === 'object') {
      const keys: Keys = {}
      for (const { id } of ACTIONS) if (typeof saved[id] === 'string') keys[id] = saved[id]
      return keys
    }
  } catch { /* Use the helm's defaults. */ }
  return defaults(kind)
}

const profiles = { sail: load('sail'), motor: load('motor') }
export const wheelKeys = (kind: WheelKind) => profiles[kind]

function save(kind: WheelKind, keys: Keys) {
  profiles[kind] = keys
  try { localStorage.setItem(storageKey(kind), JSON.stringify(keys)) } catch { /* Keep session edits. */ }
  return keys
}

export function restoreWheelKeys(kind: WheelKind) {
  return save(kind, defaults(kind))
}

export function bindWheelKey(kind: WheelKind, id: ActionId, code?: string) {
  const keys = { ...profiles[kind] }
  const scope = scopeOf(id)
  for (const action of ACTIONS) {
    const other = scopeOf(action.id)
    if (keys[action.id] === code && (scope === 'shared' || other === 'shared' || other === scope)) {
      delete keys[action.id]
    }
  }
  if (code) keys[id] = code
  else delete keys[id]
  return save(kind, keys)
}

let cached: { keys: Keys; mode: HelmMode; byCode: Map<string, ActionId> } | undefined

/** Preserve the sloop's independent engine shortcuts while sailing. An explicit
 * assignment on the Sailing tab takes precedence over that shortcut. */
export function wheelKeyActions(kind: WheelKind, mode: HelmMode) {
  const keys = wheelKeys(kind)
  if (cached?.keys === keys && cached.mode === mode) return cached.byCode
  const byCode = new Map<string, ActionId>()
  if (kind === 'sail' && mode === 'sailing') {
    for (const id of Object.keys(independentThrottles) as (keyof typeof independentThrottles)[]) {
      const code = independentThrottles[id]
      if (keys[id] === code) byCode.set(code, id)
    }
  }
  for (const { id } of actionsFor(kind === 'motor' ? 'engine' : mode, kind === 'motor')) {
    const code = keys[id]
    if (code) byCode.set(code, id)
  }
  cached = { keys, mode, byCode }
  return byCode
}
