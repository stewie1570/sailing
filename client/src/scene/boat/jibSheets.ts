import { jibFrame, SHEETS } from './geometry'

/** Maximum free swing about the forestay, positive to starboard. */
export const JIB_SHEET_MAX = 78 * Math.PI / 180

// The clew describes a circle perpendicular to the sloping forestay. Project
// a deck lead into that plane. At the shortest possible sheet length the
// clew points at the lead. Beyond it the same sheet would pull the other way.
const { tack, head, clew } = jibFrame()
const axis = head.sub(tack).normalize()
const arm = clew.sub(tack)
const lead = SHEETS.port.lead.clone().sub(tack)
const footAlong = arm.dot(axis)
const leadAlong = lead.dot(axis)
const footRadius = arm.addScaledVector(axis, -footAlong).length()
const leadRadius = lead.addScaledVector(axis, -leadAlong).length()
const leadAngle = Math.asin(lead.x / leadRadius)
const free = JIB_SHEET_MAX + leadAngle
const shortest = Math.hypot(footAlong - leadAlong, footRadius - leadRadius)
const travel = Math.sqrt(shortest ** 2 + 2 * footRadius * leadRadius * (1 - Math.cos(free))) - shortest

/** Half of the arc reachable with this much line paid out, by the cosine rule. */
function reach(haul: number) {
  if (haul <= 0) return free
  if (haul >= 1) return 0
  const length = shortest + travel * (1 - haul)
  return Math.acos(1 - (length ** 2 - shortest ** 2) / (2 * footRadius * leadRadius))
}

function haulAt(angle: number) {
  const length = Math.sqrt(shortest ** 2 + 2 * footRadius * leadRadius * (1 - Math.cos(angle)))
  return 1 - (length - shortest) / travel
}

/** Take up the excess line as the sail rolls onto the stay, retaining the trim angle. */
export function jibSheetLength(haul: number, hoist: number) {
  if (hoist === 1) return shortest + travel * (1 - haul)
  const radius = hoist * footRadius
  return Math.sqrt((leadAlong - hoist * footAlong) ** 2 + (leadRadius - radius) ** 2
    + 2 * radius * leadRadius * (1 - Math.cos(reach(haul))))
}

/** A winch stops only when both sheets are taut. */
export function jibSheetRoom(other: number) {
  return haulAt(Math.max(0, 2 * leadAngle - reach(other)))
}

/** Under simultaneous hauls, split the conflict at equal angular distance
 * from each requested limit, then wind both sheets to that same clew. */
export function bothTaut(port: number, starboard: number) {
  const angle = (reach(port) - reach(starboard)) / 2
  return { jibPort: haulAt(leadAngle + angle), jibStarboard: haulAt(leadAngle - angle) }
}

export function jibAllowances(port: number, starboard: number) {
  const p = reach(port)
  const s = reach(starboard)
  const min = Math.max(-JIB_SHEET_MAX, -leadAngle - p, leadAngle - s)
  const max = Math.min(JIB_SHEET_MAX, -leadAngle + p, leadAngle + s)
  // Direct simulation inputs can ask for two impossibly short sheets.
  if (min > max) return { min: (min + max) / 2, max: (min + max) / 2 }
  return { min, max }
}
