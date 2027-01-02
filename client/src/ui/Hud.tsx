import { mix, setMix } from '../audio/sound'
import { Modal } from './Modal'
import { useEffect, useRef, useState } from 'react'
import { leaveGame, useSession } from '../net/session'
import { resetChallenge, startChallenge } from '../scene/challenge'
import { expedition, useVessel } from '../scene/boat/vessel'
import { formatDocking, speedKnots, telemetry } from '../scene/boat/telemetry'
import { ChallengeBanner, ChallengeResult } from './ChallengeHud'
import { HelmDock } from './HelmDock'
import { AisNote } from './AisNote'
import { NavMap } from './NavMap'
import { WheelSlider } from './WheelSlider'
import { perf } from '../scene/quality'
import { formatTime, gameMinutes } from '../scene/dayClock'
import { subscribeRenderFrame } from '../scene/framePacing'
import { canFullscreen, enterFullscreen, exitFullscreen, fullscreenElement, watchGameFullscreen } from './fullscreen'

function SoundSettings({ close }: { close: () => void }) {
  const [levels, setLevels] = useState(mix)
  function change(next: typeof mix) {
    setMix(next)
    setLevels(next)
  }

  return (
    <Modal title="Sound" onClose={close} onCancel={close} onKeyDown={e => e.stopPropagation()}>
      <div className="sound-settings">
        <label>
          <input type="checkbox" checked={levels.muted}
            onChange={e => change({ ...levels, muted: e.target.checked })} />
          Mute all sounds
        </label>
        {(['engines', 'sails', 'water', 'impacts'] as const).map(channel => (
          <label key={channel}>
            <span>{channel}</span>
            <input type="range" min="0" max="100" value={levels[channel]} disabled={levels.muted}
              onChange={e => change({ ...levels, [channel]: e.target.valueAsNumber })} />
            <span aria-hidden="true">{levels[channel]}%</span>
          </label>
        ))}
      </div>
    </Modal>
  )
}

function SimMenu() {
  const [sound, setSound] = useState(false)
  const vessel = useVessel()
  const [open, setOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(() => !!fullscreenElement())
  const [fullscreenOk] = useState(canFullscreen)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => watchGameFullscreen(setFullscreen), [])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="sim-menu" ref={rootRef}>
      <button
        type="button"
        className="hamburger"
        aria-label="Menu"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="sim-menu-list"
        onClick={() => setOpen((value) => !value)}
      >
        <span />
        <span />
        <span />
      </button>
      {sound && <SoundSettings close={() => setSound(false)} />}
      {open && (
        <div className="sim-menu-list" id="sim-menu-list" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              resetChallenge()
              void leaveGame()
            }}
          >
            Exit
          </button>
          {vessel !== 'triton' && <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              startChallenge()
            }}
          >
            Challenge
          </button>}
          <button type="button" role="menuitem" aria-haspopup="dialog" onClick={() => {
            setOpen(false)
            setSound(true)
          }}>
            Sound
          </button>
          {fullscreenOk && (
            <button
              type="button"
              role="menuitem"
              aria-pressed={fullscreen}
              onClick={() => {
                setOpen(false)
                void (fullscreen ? exitFullscreen() : enterFullscreen())
              }}
            >
              {fullscreen ? 'Exit full screen' : 'Full screen'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function BoatSpeed() {
  const valueRef = useRef<HTMLSpanElement>(null)
  const timeRef = useRef<HTMLTimeElement>(null)
  const dockingRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let shown = ''
    let shownMinute = -1
    const update = () => {
      const node = valueRef.current
      if (!node) return
      const kn = speedKnots(telemetry.speed, telemetry.sway)
      const text = `${kn < -0.05 ? '−' : ''}${Math.abs(kn).toFixed(1)}`
      if (text !== shown) {
        shown = text
        node.textContent = text
      }
      const minute = Math.floor(gameMinutes())
      if (timeRef.current && minute !== shownMinute) {
        shownMinute = minute
        timeRef.current.textContent = formatTime(minute)
      }
      const hint = dockingRef.current
      const docking = formatDocking(telemetry.docking)
      if (hint && hint.textContent !== docking) hint.textContent = docking
    }
    update()
    return subscribeRenderFrame(update)
  }, [])

  return (
    <div className="hud hud-speed">
      <div className="hud-speed-label">Speed</div>
      <div className="hud-speed-value">
        <span ref={valueRef}>0.0</span>
        <span className="hud-speed-unit">kn</span>
        <time className="hud-time" ref={timeRef} title="Lake time" />
      </div>
      <div className="hud-docking" ref={dockingRef} />
    </div>
  )
}

function RoomChip() {
  const session = useSession()
  const [copied, setCopied] = useState(false)
  if (session.role === 'solo' || !session.code) return null

  return (
    <div className="room-chip">
      <div>
        <div className="room-kicker" role="status">
          {session.link === 'down' ? 'Reconnecting…' : session.role === 'host' ? 'Hosting' : 'Aboard'}
        </div>
        <div className="room-code">{session.code}</div>
      </div>
      <button
        type="button"
        onClick={() => {
          const code = session.code
          if (!code || !navigator.clipboard) return
          void navigator.clipboard.writeText(code).then(() => {
            setCopied(true)
            window.setTimeout(() => setCopied(false), 1500)
          }).catch(() => {})
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

export function Hud({ loading }: { loading: boolean }) {
  const session = useSession()
  const vessel = useVessel()
  const statsRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let shown = ''
    const write = () => {
      const node = statsRef.current
      if (!node) return
      const text = `${perf.fps > 0 ? `${perf.fps.toFixed(0)} fps` : '— fps'} · ${perf.drawCalls} draws · ${(perf.triangles / 1000).toFixed(0)}k tris`
      if (text !== shown) {
        shown = text
        node.textContent = text
      }
    }
    write()
    const id = setInterval(write, 500)
    return () => clearInterval(id)
  }, [])

  useEffect(() => () => resetChallenge(), [])

  const inRoom = session.role !== 'solo' && (!!session.code || session.roster.length > 0)

  return (
    <>
      <div className="hud-stack">
        <div className="hud hud-status">
          <div className="hud-row">
            <span className={`dot ${linkDot(session)}`} />
            <span className="hud-label">{linkLabel(session)}</span>
          </div>
          <div className="hud-row hud-dim" ref={statsRef}>
            — fps · 0 draws · 0k tris
          </div>
          <div className="hud-row quality">
            <SimMenu />
          </div>
        </div>

        <ChallengeBanner />
      </div>

      <BoatSpeed />

      {inRoom && (
        <div className="hud hud-room">
          <RoomChip />
          {session.roster.length > 0 && (
            <div className="room-names">
              {session.roster.map((seat) => (
                <span key={seat.playerId}>
                  {seat.name}
                  {seat.playerId === session.playerId ? ' (you)' : ''}
                  {seat.host ? ' · host' : ''}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="hud hud-bottom">
        {loading
          ? 'Loading chart…'
          : vessel === 'eclipse' ? 'Drag levers to set power · cyan marks show actual response'
          : vessel === 'triton' ? 'Release the stick to idle · surface and stop in the stern circle for pickup'
          : vessel === 'motor'
            ? 'Steer with ← → · throttle with ↑ ↓ · use short bursts to turn at low speed'
            : vessel === 'ferry'
              ? 'Drag to look · scroll onto the deck for the bridge · place each pod lever'
              : 'Drag to look · pinch or scroll to zoom · the gear sets a controller'}
      </div>

      <ChallengeResult />
      <NavMap />
      {session.role === 'host' || session.role === 'guest' ? <AisNote /> : null}
      <HelmDock />
      {!expedition(vessel) && <WheelSlider />}
    </>
  )
}

function linkDot(session: ReturnType<typeof useSession>): string {
  if (session.role === 'solo') return 'dot-solo'
  if (session.link === 'up') return 'dot-connected'
  if (session.link === 'down' || session.link === 'connecting') return 'dot-connecting'
  return 'dot-disconnected'
}

function linkLabel(session: ReturnType<typeof useSession>): string {
  if (session.role === 'solo') return 'Solo'
  const count = session.roster.length
  const sailors = `${count} sailor${count === 1 ? '' : 's'}`
  if (session.link === 'down') return `Reconnecting · ${sailors}`
  if (session.link === 'connecting') return 'Connecting…'
  const lag = session.latencyMs != null ? ` · ${session.latencyMs} ms` : ''
  return `${sailors}${lag}`
}
