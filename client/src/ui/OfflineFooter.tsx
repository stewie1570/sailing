import { useEffect, useState } from 'react'

const supported = import.meta.env.PROD && 'serviceWorker' in navigator
const ready = 'Ready for offline play'

function installed(worker: ServiceWorker) {
  return new Promise<void>((resolve, reject) => {
    function check() {
      if (worker.state === 'installing') return
      worker.removeEventListener('statechange', check)
      if (worker.state === 'redundant') reject(new Error('Installation failed'))
      else resolve()
    }
    worker.addEventListener('statechange', check)
    check()
  })
}

async function download(checkForUpdate: boolean) {
  const workers = navigator.serviceWorker
  const existing = await workers.getRegistration('/')
  const registration = existing ?? await workers.register('/sw.js', { updateViaCache: 'none' })
  if (checkForUpdate && existing && !existing.installing && !existing.waiting) {
    await existing.update()
  }
  if (registration.installing) await installed(registration.installing)
  // The first install briefly waits too, before automatically taking control.
  if (!registration.active) {
    if (!registration.waiting) throw new Error('No installed worker')
    await workers.ready
  }
  return registration.waiting
}

export function OfflineFooter({ disabled }: { disabled: boolean }) {
  const [busy, setBusy] = useState(supported)
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null)
  const [status, setStatus] = useState(supported ? 'Saving for offline play…' : 'Offline play unavailable')

  useEffect(() => {
    if (!supported) return
    download(false).then(worker => {
      setWaiting(worker)
      setStatus(ready)
    }).catch(() => setStatus('Offline download failed. Try again.'))
      .finally(() => setBusy(false))
  }, [])

  async function update() {
    setBusy(true)
    if (waiting) {
      // Only restart the tab where the player requested it.
      if (waiting.state !== 'installed') return window.location.reload()
      navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
      waiting.postMessage('activate')
      return
    }
    if (!navigator.onLine) {
      setStatus('You’re offline. Reconnect to check for updates.')
      setBusy(false)
      return
    }
    setStatus('Checking for updates…')
    try {
      const worker = await download(true)
      setWaiting(worker)
      setStatus('Up to date · ' + ready)
    } catch {
      setStatus(navigator.serviceWorker.controller
        ? 'Update failed. Your current version is still available.'
        : 'Offline download failed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <footer className="menu-version">
      <span>Version {import.meta.env.GAME_VERSION ?? 'v1.0.0.0 (dev)'}</span>
      {supported && (
        <button type="button" disabled={disabled || busy} onClick={update}>
          {waiting ? 'Restart to update' : 'Download update'}
        </button>
      )}
      {import.meta.env.PROD && <span role="status">{waiting ? 'Update downloaded' : status}</span>}
    </footer>
  )
}
