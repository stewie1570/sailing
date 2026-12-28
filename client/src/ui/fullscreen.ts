type FullscreenDoc = Document & {
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => Promise<void> | void
}

type FullscreenEl = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void
}

function doc(): FullscreenDoc {
  return document as FullscreenDoc
}

export function fullscreenElement() {
  return document.fullscreenElement ?? doc().webkitFullscreenElement ?? null
}

export function canFullscreen() {
  const el = document.documentElement as FullscreenEl
  return typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function'
}

const preferenceKey = 'sailing.fullscreen'
let gameActive = false

// Request from the launch gesture, before room negotiation can consume user activation.
export function restoreGameFullscreen() {
  gameActive = true
  try {
    if (localStorage.getItem(preferenceKey) === 'true' && !fullscreenElement()) {
      void enterFullscreen()
    }
  } catch {
    // Storage may be disabled.
  }
}

/** Only watch for changes while the sailing HUD is mounted. */
export function watchGameFullscreen(setFullscreen: (enabled: boolean) => void) {
  const sync = () => {
    const enabled = !!fullscreenElement()
    setFullscreen(enabled)
    if (!gameActive) return
    try {
      localStorage.setItem(preferenceKey, String(enabled))
    } catch {
      // Storage may be disabled.
    }
  }
  document.addEventListener('fullscreenchange', sync)
  document.addEventListener('webkitfullscreenchange', sync)
  // Restoration may have finished before mount, or been denied. Only persist changes.
  setFullscreen(!!fullscreenElement())
  return () => {
    document.removeEventListener('fullscreenchange', sync)
    document.removeEventListener('webkitfullscreenchange', sync)
  }
}

export function endGameFullscreen() {
  // The HUD may still be mounted while leaving a room.
  gameActive = false
  exitFullscreen()
}

export async function enterFullscreen() {
  const el = document.documentElement as FullscreenEl
  try {
    if (el.requestFullscreen) await el.requestFullscreen()
    else await el.webkitRequestFullscreen?.()
    // A failed or cancelled room can return to the menu before the request resolves.
    if (!gameActive) exitFullscreen()
  } catch {
    // A denied request should leave the game playable and the preference intact.
  }
}

/** Leave fullscreen if the page is in it. Safe to call when it is not. */
export function exitFullscreen() {
  if (!fullscreenElement()) return
  const leaving = document.exitFullscreen?.() ?? doc().webkitExitFullscreen?.()
  void Promise.resolve(leaving).catch(() => {})
}
