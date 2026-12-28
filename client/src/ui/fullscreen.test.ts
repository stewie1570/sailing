import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { endGameFullscreen, restoreGameFullscreen, watchGameFullscreen } from './fullscreen'

const requestFullscreen = vi.fn()
const key = 'sailing.fullscreen'

function change(enabled: boolean, event = 'fullscreenchange') {
  Object.assign(document, { fullscreenElement: enabled ? document.documentElement : null })
  document.dispatchEvent(new Event(event))
}

beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) })
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    documentElement: { requestFullscreen },
    exitFullscreen: () => change(false),
  }))
})

afterEach(() => {
  endGameFullscreen()
  requestFullscreen.mockReset()
  vi.unstubAllGlobals()
})

it('restores fullscreen on the next launch even if the menu exit fires before HUD cleanup', () => {
  restoreGameFullscreen()
  expect(requestFullscreen).not.toHaveBeenCalled()
  const cleanup = watchGameFullscreen(vi.fn())
  change(true)
  expect(localStorage.getItem(key)).toBe('true')
  endGameFullscreen()
  expect(document.fullscreenElement).toBeNull()
  cleanup()
  restoreGameFullscreen()
  expect(requestFullscreen).toHaveBeenCalledOnce()
})

it('remembers a browser exit while sailing and ignores changes outside the HUD', () => {
  restoreGameFullscreen()
  const cleanup = watchGameFullscreen(vi.fn())
  change(true)
  change(false, 'webkitfullscreenchange')
  cleanup()
  change(true)
  endGameFullscreen()
  restoreGameFullscreen()
  expect(localStorage.getItem(key)).toBe('false')
  expect(requestFullscreen).not.toHaveBeenCalled()
})

it('keeps the preference if the browser rejects the request', async () => {
  localStorage.setItem(key, 'true')
  requestFullscreen.mockRejectedValueOnce(new Error('denied'))
  restoreGameFullscreen()
  await Promise.resolve()
  const update = vi.fn()
  const cleanup = watchGameFullscreen(update)
  expect(update).toHaveBeenCalledWith(false)
  expect(localStorage.getItem(key)).toBe('true')
  cleanup()
})

it('leaves fullscreen if a pending request succeeds after cancellation', async () => {
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  requestFullscreen.mockReturnValueOnce(pending)
  localStorage.setItem(key, 'true')
  restoreGameFullscreen()
  endGameFullscreen()
  change(true)
  finish()
  await pending
  expect(document.fullscreenElement).toBeNull()
})
