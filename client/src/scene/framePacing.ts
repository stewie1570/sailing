/**
 * Keep a steady schedule through uneven requestAnimationFrame timestamps.
 * A little early tolerance handles fractional vsyncs. Starting a new schedule
 * on every late tick, though, turns ordinary jitter into missed frames.
 */
export interface FramePacer {
  shouldAdvance: (now: number) => boolean
  reset: () => void
}

export function createFramePacer(maxFps: number, toleranceMs = 2): FramePacer {
  const stepMs = 1000 / Math.max(1, maxFps)
  // Recover at most a third of a frame, including early tolerance. At 30 FPS
  // that leaves at least 22 ms between draws, so we skip the next 60 Hz tick.
  // At 40 FPS on 60 Hz, alternate two refreshes and one. Allow jitter
  // on the single-refresh interval so it doesn't push the schedule back.
  const minGapMs = (2 * stepMs) / 3 - (maxFps === 40 ? toleranceMs : 0)
  let nextDue = Number.NEGATIVE_INFINITY

  return {
    shouldAdvance(now: number) {
      if (now + toleranceMs < nextDue) return false
      if (now >= nextDue + stepMs) {
        // First frame or an entire slot missed. Drop all accumulated delay.
        nextDue = now + stepMs
      } else {
        // Keep the original cadence unless that would put two draws too close.
        nextDue = Math.max(nextDue + stepMs, now + minGapMs + toleranceMs)
      }
      return true
    },
    reset() {
      nextDue = Number.NEGATIVE_INFINITY
    },
  }
}

type FrameListener = (now: number) => void
const frameListeners = new Set<FrameListener>()

/** Subscribe to run right after each rendered 3D frame instead of spinning a 60 Hz rAF loop. */
export function subscribeRenderFrame(listener: FrameListener): () => void {
  frameListeners.add(listener)
  return () => {
    frameListeners.delete(listener)
  }
}

export function notifyRenderFrame(now: number) {
  frameListeners.forEach((listener) => listener(now))
}
