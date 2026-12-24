import { useEffect, useSyncExternalStore } from 'react'
import { bothTaut, jibSheetRoom } from './jibSheets'
import { telemetry } from './telemetry'

export interface Helm {
  /** −1 full astern, 0 stop, +1 full ahead. */
  port: number
  starboard: number
  /** −1 hard to port, 0 rudder parallel with the hull, +1 hard to starboard. */
  rudder: number
  /** 0 rolls the main into the boom, 1 hoists it. The slider sets this directly. */
  halyard: number
  /** 0 sheets the boom to the centreline, 1 eases it out to the shrouds. */
  sheet: number
  /** Jib furler. 0 is rolled onto the forestay, 1 is fully out. */
  jib: number
  /**
   * Spinnaker. 0 is doused, 1 is fully set.
   * The jib and the spinnaker are the two headsails, and only one can be
   * out. While either is past the furled stop, the other furler is locked.
   * The main is separate and can stay set with whichever headsail is flying.
   */
  spin: number
  /** Independent winch hauls. With the kite set, the windward one trims the guy. */
  jibPort: number
  jibStarboard: number
}

export type Control = 'port' | 'starboard' | 'rudder' | 'sheet' | 'jib' | 'spin' | 'jibPort' | 'jibStarboard' | 'halyard'

/** How close a released throttle must be to sit in the stop notch. */
export const NEUTRAL_GRAB = 0.07
export const NEUTRAL_RELEASE = 0.13
/** Amidships notch, narrower than the throttle stop. */
export const RUDDER_GRAB = 0.045
export const RUDDER_RELEASE = 0.08

// Keep the pilot's blade angle out of the manual controls. A controller can
// report the same lever positions every frame, even when no one is steering.
type HelmState = Helm & { heldYaw: number | null }

const ZERO: HelmState = {
  heldYaw: null,
  port: 0,
  starboard: 0,
  rudder: 0,
  halyard: 0,
  sheet: 0.5,
  jib: 0,
  spin: 0,
  jibPort: 0,
  jibStarboard: 0,
}
let helm = ZERO
const listeners = new Set<() => void>()
const drag: Record<Control, boolean> = {
  port: false,
  starboard: false,
  rudder: false,
  sheet: false,
  jib: false,
  spin: false,
  jibPort: false,
  jibStarboard: false,
  halyard: false,
}

function clamp(v: number) {
  return Math.min(1, Math.max(-1, v))
}

function clamp01(v: number) {
  return Math.min(1, Math.max(0, v))
}

export function getHelm(): HelmState {
  return helm
}

/** Hand back a centred wheel instead of leaving the last correction applied. */
export function setHeadingHold(heldYaw: number | null) {
  helm = { ...helm, rudder: 0, heldYaw }
  listeners.forEach((listener) => listener())
}

export function toggleHeadingHold() {
  if (telemetry.ready) setHeadingHold(helm.heldYaw === null ? telemetry.yaw : null)
}

/** A new outing starts stopped, furled, and amidships. The sliders read this store. */
export function resetHelm() {
  helm = { ...ZERO }
  for (const key of Object.keys(drag) as Control[]) drag[key] = false
  listeners.forEach((listener) => listener())
}

/** If both sheets come taut, hold the one that was already set. */
export function limitJibSheets(port: number, starboard: number, portSet: boolean, stbdSet: boolean) {
  const p = clamp01(port)
  const s = clamp01(starboard)
  const maxPort = jibSheetRoom(s)
  if (p <= maxPort + 1e-9) return { jibPort: p, jibStarboard: s }
  if (portSet && !stbdSet) return { jibPort: maxPort, jibStarboard: s }
  if (stbdSet && !portSet) return { jibPort: p, jibStarboard: jibSheetRoom(p) }
  return bothTaut(p, s)
}

/**
 * Past this, that headsail has cloth out. The other furler stays locked
 * until this one is rolled back to the stop.
 */
export const HEADSAIL_OUT = 0.04

/**
 * The jib and the spinnaker cannot both be out. While either furler is past
 * the stop, the other cannot be paid out. Furling the sail that is out
 * leaves the other where it was, and the main is not part of this choice.
 * If both leave the stop in one update, the larger step is the sail being
 * set; an equal step keeps the jib.
 */
export function exclusiveHeadsails(
  prevJib: number,
  prevSpin: number,
  jib: number,
  spin: number,
): { jib: number; spin: number } {
  jib = clamp01(jib)
  spin = clamp01(spin)
  const jibOut = prevJib >= HEADSAIL_OUT
  const spinOut = prevSpin >= HEADSAIL_OUT
  if (jibOut && spinOut) return { jib: Math.min(jib, prevJib), spin: Math.min(spin, prevSpin) }
  if (jibOut) return { jib, spin: Math.min(spin, prevSpin) }
  if (spinOut) return { jib: Math.min(jib, prevJib), spin }
  if (jib <= HEADSAIL_OUT || spin <= HEADSAIL_OUT) return { jib, spin }
  if (spin - prevSpin > jib - prevJib) return { jib: 0, spin }
  return { jib, spin: 0 }
}

export function updateHelm(patch: Partial<Helm>) {
  const heads = exclusiveHeadsails(helm.jib, helm.spin, patch.jib ?? helm.jib, patch.spin ?? helm.spin)
  const port = patch.jibPort ?? helm.jibPort
  const starboard = patch.jibStarboard ?? helm.jibStarboard
  const sheets = heads.spin >= HEADSAIL_OUT
    ? { jibPort: clamp01(port), jibStarboard: clamp01(starboard) }
    : limitJibSheets(port, starboard, port !== helm.jibPort, starboard !== helm.jibStarboard)
  const next: HelmState = {
    heldYaw: helm.heldYaw,
    port: clamp(patch.port ?? helm.port),
    starboard: clamp(patch.starboard ?? helm.starboard),
    rudder: clamp(patch.rudder ?? helm.rudder),
    halyard: clamp01(patch.halyard ?? helm.halyard),
    sheet: clamp01(patch.sheet ?? helm.sheet),
    jib: heads.jib,
    spin: heads.spin,
    jibPort: sheets.jibPort,
    jibStarboard: sheets.jibStarboard,
  }
  const tookOver = next.port !== helm.port || next.starboard !== helm.starboard || next.rudder !== helm.rudder
  if (tookOver) next.heldYaw = null
  if (
    !tookOver &&
    next.halyard === helm.halyard &&
    next.sheet === helm.sheet &&
    next.jib === helm.jib &&
    next.spin === helm.spin &&
    next.jibPort === helm.jibPort &&
    next.jibStarboard === helm.jibStarboard
  ) {
    return
  }
  helm = next
  listeners.forEach((l) => l())
}

export function setControlDrag(which: Control, down: boolean) {
  drag[which] = down
  // Grabbing the wheel at centre also takes over from a deflected pilot.
  if (which === 'rudder' && down && helm.heldYaw !== null) setHeadingHold(null)
}

export function controlDrag(which: Control) {
  return drag[which]
}

/** Magnetic notch. `held` widens the band so the lever stays put until it is pushed clear. */
export function detent(raw: number, held: boolean, grab: number, release: number) {
  const band = held ? release : grab
  if (Math.abs(raw) <= band) return { value: 0, held: true }
  return { value: clamp(raw), held: false }
}

export function useHelm(): HelmState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => helm,
  )
}

const THROTTLE_RATE = 0.85
const RUDDER_RATE = 1.05
const SHEET_RATE = 0.5
const KEY_HOLD_MS = 180

export type HelmMode = 'engine' | 'sailing'

function nudge(value: number, delta: number, heldUntil: number, now: number): { value: number; heldUntil: number } {
  if (delta === 0) return { value, heldUntil }
  if (value === 0 && heldUntil > now) return { value: 0, heldUntil }
  const next = clamp(value + delta)
  if ((value > 0 && next < 0) || (value < 0 && next > 0)) return { value: 0, heldUntil: now + KEY_HOLD_MS }
  return { value: next, heldUntil }
}

/** True when the key belongs to a text field, including the AIS note. */
export function isTypingTarget(event: KeyboardEvent) {
  const fromEvent = event.target instanceof Element ? event.target : null
  if (fromEvent?.closest('input, textarea, select, [contenteditable="true"]')) return true
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body) return false
  if (active.isContentEditable) return true
  const tag = active.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

/**
 * On the engine tab, up and down trim both screws. On the sailing tab those
 * keys ease and harden the sheet instead. Left and right always steer.
 * Q/A and E/D still move one screw, so a keyboard can split the engines.
 */
export function useHelmKeyboard(mode: HelmMode, single = false) {
  useEffect(() => {
    const held = new Set<string>()
    const pause = { port: 0, starboard: 0, rudder: 0 }
    let raf = 0
    let last = performance.now()

    const arrowsDriveEngines = mode === 'engine'
    const drivesPort = () => (arrowsDriveEngines && (held.has('ArrowUp') || held.has('ArrowDown'))) || held.has('KeyQ') || held.has('KeyA')
    const drivesStbd = () => (arrowsDriveEngines && (held.has('ArrowUp') || held.has('ArrowDown'))) || held.has('KeyE') || held.has('KeyD')
    const drivesRudder = () => held.has('ArrowLeft') || held.has('ArrowRight')

    const release = () => {
      const h = getHelm()
      const port = !drivesPort() && !drag.port && Math.abs(h.port) <= NEUTRAL_RELEASE ? 0 : h.port
      const starboard = !drivesStbd() && !drag.starboard && Math.abs(h.starboard) <= NEUTRAL_RELEASE ? 0 : h.starboard
      const rudder = !drivesRudder() && !drag.rudder && Math.abs(h.rudder) <= RUDDER_RELEASE ? 0 : h.rudder
      updateHelm({ port, starboard, rudder })
    }

    const stop = () => {
      if (!raf) return
      cancelAnimationFrame(raf)
      raf = 0
    }
    const tick = (now: number) => {
      if (held.size === 0) {
        raf = 0
        return
      }
      raf = requestAnimationFrame(tick)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const h = getHelm()
      let port = h.port
      let starboard = h.starboard
      let rudder = h.rudder
      let sheet = h.sheet
      const both = arrowsDriveEngines ? (held.has('ArrowUp') ? 1 : 0) - (held.has('ArrowDown') ? 1 : 0) : 0
      const portDelta = both + (held.has('KeyQ') ? 1 : 0) - (held.has('KeyA') ? 1 : 0)
      const stbdDelta = both + (held.has('KeyE') ? 1 : 0) - (held.has('KeyD') ? 1 : 0)
      const rudderDelta = (held.has('ArrowRight') ? 1 : 0) - (held.has('ArrowLeft') ? 1 : 0)
      const sheetDelta = arrowsDriveEngines ? 0 : (held.has('ArrowUp') ? 1 : 0) - (held.has('ArrowDown') ? 1 : 0)
      if (!single && !drag.port && portDelta !== 0) {
        const step = nudge(port, portDelta * THROTTLE_RATE * dt, pause.port, now)
        port = step.value
        pause.port = step.heldUntil
      }
      if (!drag.starboard && stbdDelta !== 0) {
        const step = nudge(starboard, stbdDelta * THROTTLE_RATE * dt, pause.starboard, now)
        starboard = step.value
        pause.starboard = step.heldUntil
      }
      if (!drag.rudder && rudderDelta !== 0) {
        const step = nudge(rudder, rudderDelta * RUDDER_RATE * dt, pause.rudder, now)
        rudder = step.value
        pause.rudder = step.heldUntil
      }
      if (!drag.sheet && sheetDelta !== 0) sheet = clamp01(sheet + sheetDelta * SHEET_RATE * dt)
      updateHelm({ port, starboard, rudder, sheet })
    }
    const start = () => {
      if (raf) return
      last = performance.now()
      raf = requestAnimationFrame(tick)
    }

    const down = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      if (isTypingTarget(e)) return
      if (single && !e.code.startsWith('Arrow')) return
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyQ', 'KeyA', 'KeyE', 'KeyD'].includes(e.code)) return
      e.preventDefault()
      held.add(e.code)
      start()
    }
    const up = (e: KeyboardEvent) => {
      if (!held.has(e.code)) return
      held.delete(e.code)
      if (held.size === 0) stop()
      release()
    }

    const blur = () => {
      held.clear()
      stop()
      release()
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', blur)
    return () => {
      stop()
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', blur)
    }
  }, [mode, single])
}
