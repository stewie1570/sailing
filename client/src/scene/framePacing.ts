/**
 * Paces the 3D render loop and notifies HUD subscribers once per rendered frame.
 *
 * A naive `now - last < 1000 / 30` gate sits right on two 60 Hz vsyncs
 * (33.33 ms), so sub-millisecond timer jitter drops every other frame to
 * 50 ms (20 FPS) and causes rapid 30/20/15 FPS oscillation. Allowing a small
 * tolerance locks smoothly to 2 vsyncs at 60 Hz (or 3 at 90 Hz, 4 at 120 Hz),
 * and re-anchoring whenever a frame arrives late prevents catch-up bursts on
 * slower tablets.
 */
export interface FramePacer {
  shouldAdvance: (now: number) => boolean
  reset: () => void
}

export function createFramePacer(maxFps: number, toleranceMs = 2): FramePacer {
  const stepMs = 1000 / Math.max(1, maxFps)
  let nextDue = Number.NEGATIVE_INFINITY

  return {
    shouldAdvance(now: number) {
      if (nextDue === Number.NEGATIVE_INFINITY) {
        nextDue = now + stepMs
        return true
      }
      if (now + toleranceMs < nextDue) return false
      if (now > nextDue + toleranceMs) {
        nextDue = now + stepMs
      } else {
        nextDue += stepMs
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
