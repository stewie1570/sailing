/** Returns false when the browser does not allow gamepad access. */
export function forEachConnectedPad(visit: (pad: Gamepad) => void) {
  let list: ArrayLike<Gamepad | null> | undefined
  try {
    list = navigator.getGamepads?.()
  } catch {
    return false
  }
  if (!list) return false
  // Older Chrome GamepadLists are indexed but not iterable.
  for (let i = 0; i < list.length; i++) {
    try {
      const pad = list[i]
      if (pad && pad.connected !== false) visit(pad)
    } catch {
      // A device can drop out mid-sample. Keep going through the other slots.
    }
  }
  return true
}

const BURST_MS = 150
const RELEASE_SECONDS = 0.3

type VibrationResult = 'complete' | 'preempted' | 'unsupported' | 'failed'

const effects = {
  'dual-rumble': { duration: BURST_MS, strongMagnitude: 0.8, weakMagnitude: 0.5 },
  'trigger-rumble': { duration: BURST_MS, leftTrigger: 0.8, rightTrigger: 0.8 },
} as const

async function rumble(pad: Gamepad): Promise<VibrationResult> {
  const actuator = pad.vibrationActuator as GamepadHapticActuator & { effects?: readonly GamepadHapticEffectType[] }
  let attempted = false
  if (typeof actuator?.playEffect === 'function') {
    // Older browsers implement dual rumble without advertising an effects list.
    const supported = actuator.effects ?? ['dual-rumble']
    for (const effect of ['dual-rumble', 'trigger-rumble'] as const) {
      if (!supported.includes(effect)) continue
      attempted = true
      try {
        const result = await actuator.playEffect(effect, effects[effect])
        if (result === 'complete' || result === 'preempted') return result
      } catch {
        // Try the next supported effect or the older pulse API.
      }
    }
  }

  const motor = typeof actuator?.pulse === 'function' ? actuator : pad.hapticActuators?.find((a) => a?.pulse)
  if (!motor) return attempted ? 'failed' : 'unsupported'
  return (await motor.pulse(0.8, BURST_MS)) ? 'complete' : 'failed'
}

/** Both the menu test and impacts use the same burst. Null means the browser denied or lacks gamepad access. */
export function vibrateControllers() {
  const results: Promise<{ id: string; result: VibrationResult }>[] = []
  const available = forEachConnectedPad((pad) => {
    const id = pad.id || `Controller ${pad.index + 1}`
    const burst = rumble(pad).catch((): VibrationResult => 'failed')
    results.push(burst.then((result) => ({ id, result })))
  })
  return available ? Promise.all(results) : Promise.resolve(null)
}

/** One burst per impact. A scrape must go quiet before the next burst. */
export function createCollisionRumble() {
  let lastContact = -Infinity
  return (time: number) => {
    const gap = time - lastContact
    lastContact = time
    if (gap >= RELEASE_SECONDS) void vibrateControllers()
  }
}
