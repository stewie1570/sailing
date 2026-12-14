export function forEachConnectedPad(visit: (pad: Gamepad) => void) {
  let list: ArrayLike<Gamepad | null> | undefined
  try {
    list = navigator.getGamepads?.()
  } catch {
    return
  }
  if (!list) return
  // Older Chrome GamepadLists are indexed but not iterable.
  for (let i = 0; i < list.length; i++) {
    try {
      const pad = list[i]
      if (pad && pad.connected !== false) visit(pad)
    } catch {
      // A device can drop out mid-sample. Keep going through the other slots.
    }
  }
}

const BURST_MS = 150
const RELEASE_SECONDS = 0.3

function rumble(pad: Gamepad) {
  const actuator = pad.vibrationActuator
  const effect = typeof actuator?.playEffect === 'function'
    ? actuator.playEffect('dual-rumble', { duration: BURST_MS, strongMagnitude: 0.8, weakMagnitude: 0.5 })
    : (pad.hapticActuators?.[0] ?? actuator)?.pulse?.(0.8, BURST_MS)
  // The browser can reject an effect if focus or the connection is lost.
  effect?.catch(() => {})
}

/** One burst per impact. A scrape must go quiet before the next burst. */
export function createCollisionRumble() {
  let lastContact = -Infinity
  return (time: number) => {
    const gap = time - lastContact
    lastContact = time
    if (gap >= RELEASE_SECONDS) forEachConnectedPad(rumble)
  }
}
