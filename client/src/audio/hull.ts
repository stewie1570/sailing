import { WATERLINE } from '../scene/boat/drift'
import type { RigForce } from '../scene/boat/sail'
import type { VesselKind } from '../scene/boat/vessel'

// Relative pitch at low power, pitch rise to full power, and how much
// water noise reaches the helm from this close to the waterline.
export const profiles = {
  motor:   { engine: 'outboard', low: 0.82, rise: 1.25, water: 1 },
  sail:    { engine: 'diesel',   low: 0.85, rise: 0.75, water: 0.8 },
  ferry:   { engine: 'ferry',    low: 0.75, rise: 0.45, water: 0.46 },
  eclipse: { engine: 'diesel',   low: 0.56, rise: 0.32, water: 0.28 },
  triton:  { engine: 'electric', low: 1.1,  rise: 1.1,  water: 0.55 },
} as const

/** Match the mainsail animation's wind factor. A furled spinnaker can
 * still report full luff, so only count cloth visible above deck. */
export function sailFlutter({ main, jib, spin }: RigForce, mainLuff: number) {
  const cloth = Math.hypot(
    main.hoist * mainLuff,
    jib.hoist > 0.02 ? jib.hoist * jib.luff : 0,
    spin.hoist > 0.02 ? spin.hoist * spin.luff : 0,
  )
  return Math.min(1, cloth) * Math.sqrt(Math.min(1, main.aws / 12))
}

export interface Wave {
  heave: number
  pitch: number
}

/** A slap as the bow starts rising again, scaled by its fastest descent.
 * Use the deck motion already computed by the wave solver. */
export function bowSlap(kind: VesselKind) {
  const arm = WATERLINE[kind].waterlineLength / 2
  let lastTime = -Infinity, lastHeight = 0, fall = 0
  return (time: number, wave?: Wave) => {
    const dt = time - lastTime
    const height = wave ? wave.heave - arm * wave.pitch : 0
    const down = (lastHeight - height) / dt
    lastHeight = height
    lastTime = wave ? time : -Infinity
    if (dt <= 0 || dt > 0.25 || !wave) {
      fall = 0
      return 0
    }
    if (down > 0) {
      fall = Math.max(down, fall)
      return 0
    }
    const strength = Math.min(1, Math.max(0, (fall - 0.12) / 0.55))
    fall = 0
    return strength * profiles[kind].water
  }
}

/** Ignore settling under swell and repeated steps pushing against the same wall. */
export function impactGate() {
  let last = -Infinity
  return (time: number, closing: number) => {
    if (closing < 0.08) return 0
    const gap = time - last
    last = time
    return gap < 0.32 ? 0 : Math.min(1, Math.sqrt(closing / 3))
  }
}
