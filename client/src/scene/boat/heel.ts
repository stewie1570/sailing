import { JIB_AREA, SAIL_AREA, SPIN_AREA } from './sail'

/**
 * Visual heel for the 14 m cruising sloop.
 *
 * Wind on the sails pushes sideways, and that push is applied high, at the
 * centre of effort. The ballast keel resists it. A little more lead in the
 * keel than the first cut, so she only takes up four fifths of the heel that
 * sail force would have made, and she firms up at 20°. The first cut kept
 * going until the rail was down, which is the lean in a hard close reach at
 * 23 knots. The hull settles where the heeling moment and the righting moment
 * match, so the angle follows the square of the apparent wind and then stops
 * getting steeper. It is a pose on the mesh. The speed model does not read it
 * back,
 * which keeps the extra work to a few arithmetic operations a frame.
 *
 * The sideways share of a drawing sail is largest on a close reach. A beam
 * reach is only a little under that, because the apparent wind on a beam
 * reach has already hauled forward into the same band. Close-hauled is strong
 * too, once the groove is full, and it falls off as soon as the luff breaks.
 * Aft of the beam the push swings in line with the boat and she stands up.
 * Dead downwind there is nothing to lay her over.
 *
 * Positive is starboard rail down, which is where a breeze from port puts her.
 * The hull's local +x is port and +z is the bow, so this is the sign of a
 * positive roll about that bow axis.
 */

/** Full main and jib, the cloth the stiffness below was weighed against. */
const PLAN = SAIL_AREA + JIB_AREA
const MAIN_W = SAIL_AREA / PLAN
const JIB_W = JIB_AREA / PLAN
/**
 * A kite is a lot of cloth, but on the headings where it draws the force is
 * mostly along the boat. This share is the part that still lays her over.
 */
const SPIN_W = 0.38 * (SPIN_AREA / PLAN)
/**
 * sin(heel) per (m/s)² of apparent wind, with the full working sail drawing
 * on the point of sail where the sideways share is 1.
 * About 20° in a fresh close reach, before the ballast factor below.
 */
const STIFFNESS = 0.00283
/**
 * Extra weight in the keel. The sail force is unchanged; the angle she
 * settles at is this share of the heel that force would have made.
 * 0.8 is 20% less susceptible to heeling.
 */
const BALLAST = 0.8
/** Bare spar and topsides, as a fraction of the full working sail. */
const HULL_WINDAGE = 0.08
/**
 * As far as this keel will lay her over. A cruising sloop firms up here,
 * well before the rail goes under. The first cut stopped at 32°.
 */
export const HEEL_MAX = (20 * Math.PI) / 180
/**
 * Seconds for a heavy keel to take up about two thirds of a new angle.
 * A gust and a tack roll her over. They do not snap her there.
 */
export const HEEL_TAU = 0.8

function clamp01(v: number) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = x <= edge0 ? 0 : x >= edge1 ? 1 : (x - edge0) / (edge1 - edge0)
  return t * t * (3 - 2 * t)
}

/**
 * 0..1. How much of a drawing sail's push is sideways, from the apparent
 * wind angle alone. 0 is on the nose, π is dead aft. The peak sits near 60°,
 * a close reach, and a beam reach (about 90° apparent, which is a true wind
 * still forward of the quarter) is kept in that family.
 */
export function heelingShare(awa: number): number {
  const deg = Math.abs(awa) * (180 / Math.PI)
  if (deg <= 0 || deg >= 178) return 0
  const nose = deg < 40 ? smoothstep(14, 36, deg) : 1
  const run = deg > 100 ? 1 - smoothstep(108, 168, deg) : 1
  const fromPeak = (deg - 62) / 34
  const peak = Math.exp(-fromPeak * fromPeak)
  return nose * run * (0.7 + 0.3 * peak)
}

/** Side-on hull and mast, with nothing to push ahead or astern. */
function hullShare(awaAbs: number): number {
  return Math.sin(awaAbs < Math.PI ? awaAbs : Math.PI)
}

/**
 * Settled heel, radians, before the keel has had time to roll there.
 * `main`, `jib`, and `spin` are drawing cloth, 0 furled or fully luffing
 * and 1 set and quiet.
 */
export function heelTarget(awa: number, aws: number, main: number, jib: number, spin: number): number {
  const abs = Math.abs(awa)
  const cloth = clamp01(main) * MAIN_W + clamp01(jib) * JIB_W + clamp01(spin) * SPIN_W
  const powered = heelingShare(abs) * cloth
  const side = powered > hullShare(abs) * HULL_WINDAGE ? powered : hullShare(abs) * HULL_WINDAGE
  const q = aws > 0 ? aws * aws : 0
  let sine = STIFFNESS * q * side
  if (sine > 1) sine = 1
  if (sine <= 0) return 0
  let angle = Math.asin(sine) * BALLAST
  if (angle > HEEL_MAX) angle = HEEL_MAX
  return awa < 0 ? -angle : angle
}

/** Ease the present heel toward `target`. `dt` is the frame, in seconds. */
export function stepHeel(current: number, target: number, dt: number): number {
  if (!(dt > 0)) return current
  const step = dt > 0.1 ? 0.1 : dt
  const k = 1 - Math.exp(-step / HEEL_TAU)
  return current + (target - current) * k
}
