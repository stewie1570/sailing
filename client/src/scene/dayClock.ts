const MINUTES_PER_DAY = 24 * 60

// One real second is one game minute. Measure from an anchor so slow frames
// and background tabs don't slow the sun down or accumulate rounding error.
let midnightMs = 0

// New outings pick a minute of the day. Guests use the host's exact time.
export function startDay(minutes = Math.floor(Math.random() * MINUTES_PER_DAY)) {
  midnightMs = performance.now() - minutes * 1000
}

/** Fractional minutes since midnight, shared by the lighting, HUD and room snapshot. */
export function gameMinutes() {
  return ((performance.now() - midnightMs) / 1000) % MINUTES_PER_DAY
}

export function formatTime(minutes: number) {
  const hours = Math.floor(minutes / 60)
  const mins = Math.floor(minutes % 60)
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`
}
