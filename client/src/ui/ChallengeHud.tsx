import { useEffect, useRef, useState } from 'react'
import { HOLD_SECONDS, type PilotRun } from '../scene/pilotChallenge'
import { formatHeading, formatKnots, telemetry } from '../scene/boat/telemetry'
import { LAUNCH_RADIUS, type YachtRun } from '../scene/yachtChallenge'
import { dismissChallenge, formatDuration, useChallenge } from '../scene/challenge'

function useElapsed(running: boolean, startedAt: number, finishedAt: number | null) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!running) return
    const id = window.setInterval(() => setNow(performance.now()), 200)
    return () => window.clearInterval(id)
  }, [running])
  if (finishedAt != null) return finishedAt - startedAt
  if (!running) return 0
  return Math.max(0, now - startedAt)
}

const missions = {
  treasure: { title: 'Treasure recovery', result: 'Treasure recovered' },
  cable: { title: 'Underwater cable repair', result: 'Cable repaired' },
  survey: { title: 'Lakebed survey', result: 'Survey complete' },
  cruise: { title: 'Short cruise', result: 'Cruise complete' },
}

function YachtBanner({ run, elapsed }: { run: YachtRun; elapsed: number }) {
  const target = run.site ?? run.target
  const dx = target.x - telemetry.x
  const dz = target.z - telemetry.z
  const bearing = formatHeading(Math.atan2(dx, dz))
  const range = Math.round(Math.hypot(dx, dz))
  let task: string
  if (run.mission === 'cruise') {
    task = `${run.phase === 'departure' ? '1/2' : '2/2'} · Dock at ${run.target.name} pier`
  } else if (run.phase === 'recall') {
    task = 'Recover Triton and sail closer'
  } else if (run.phase === 'dive') {
    task = 'Land in the gold lakebed ring'
  } else if (run.phase === 'launch') {
    task = 'Stop Eclipse and launch Triton'
  } else {
    task = `Sail within ${LAUNCH_RADIUS} m of the mark`
  }
  return (
    <div className="hud challenge-banner yacht-challenge">
      <div className="challenge-kicker">{missions[run.mission].title}</div>
      <strong aria-live="polite">{task}</strong>
      <div className="challenge-clock">
        {run.phase !== 'recall' && `${bearing} · ${range} m · `}{formatDuration(elapsed)}
      </div>
    </div>
  )
}

function PilotBanner({ pilot, elapsed }: { pilot: PilotRun; elapsed: number }) {
  const { ship, side, held } = pilot
  const dx = ship.x - telemetry.x, dz = ship.z - telemetry.z
  const range = Math.round(Math.hypot(dx, dz))
  const guide = range > 90
    ? `Bearing ${formatHeading(Math.atan2(dx, dz))} · ${range} m`
    : `Match ${formatHeading(ship.yaw)} · ${formatKnots(ship.speed, ship.sway)}`
  return (
    <div className="hud challenge-banner yacht-challenge">
      <div className="challenge-kicker">Pilot drop-off · {pilot.target === 'ferry' ? 'Ferry' : 'Supriya'}</div>
      <strong>{side
        ? `${side === 1 ? 'Port' : 'Starboard'} · Hold for ${(Math.ceil((HOLD_SECONDS - held) * 10) / 10).toFixed(1)} s`
        : `Stay alongside either gold ${pilot.target === 'ferry' ? 'ladder' : 'dock'} for ${HOLD_SECONDS} s`}</strong>
      <div className="challenge-clock">{guide} · {formatDuration(elapsed)}</div>
    </div>
  )
}

export function ChallengeBanner() {
  const challenge = useChallenge()
  const running = challenge.phase !== 'idle' && challenge.finishedAt == null
  const elapsed = useElapsed(running, challenge.startedAt, challenge.finishedAt)
  if (!running) return null
  if (challenge.pilot) return <PilotBanner pilot={challenge.pilot} elapsed={elapsed} />
  if (challenge.yacht) return <YachtBanner run={challenge.yacht} elapsed={elapsed} />
  const cars = challenge.kind === 'ferry'
  const task = cars
    ? challenge.phase === 'pickup'
      ? `Pick up the cars at ${challenge.harborName}`
      : `Deliver the cars to ${challenge.harborName}`
    : challenge.phase === 'pickup'
      ? `Pick up the package at ${challenge.harborName}`
      : `Deliver the package to ${challenge.harborName}`
  return (
    <div className="hud challenge-banner" aria-live="polite">
      <div className="challenge-kicker">Challenge</div>
      <strong>{task}</strong>
      <div className="challenge-clock">{formatDuration(elapsed)}</div>
    </div>
  )
}

export function ChallengeResult() {
  const challenge = useChallenge()
  const dialogRef = useRef<HTMLDivElement>(null)
  const ferry = challenge.pilot?.target === 'ferry'
  const ship = ferry ? 'the ferry' : 'Supriya'
  const missed = challenge.phase === 'missed'
  const open = challenge.finishedAt != null
  useEffect(() => {
    if (open) dialogRef.current?.focus()
  }, [open])
  if (!open || challenge.finishedAt == null) return null
  const yacht = challenge.yacht
  const took = formatDuration(challenge.finishedAt - challenge.startedAt)
  return (
    <div className="challenge-backdrop">
      <div
        ref={dialogRef}
        className="challenge-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="challenge-title"
        tabIndex={-1}
      >
        <p className="challenge-kicker">{missed ? 'Transfer missed' : 'Challenge complete'}</p>
        <h2 id="challenge-title">{missed ? `${ferry ? 'The ferry' : 'Supriya'} has docked` :
          challenge.pilot ? 'Pilot delivered' : yacht ? missions[yacht.mission].result :
          challenge.kind === 'ferry' ? 'Cars delivered' : 'Package delivered'}</h2>
        <p className="challenge-time">{took}</p>
        <p className="challenge-note">
          {missed ? `The pilot must board while ${ship} is moving.` :
            challenge.pilot ? `The pilot boarded ${ship} on the way to ${challenge.harborName}.` :
            yacht ? (yacht.mission === 'cruise'
            ? `Eclipse visited both yacht piers and finished at ${yacht.target.name}.`
            : 'Triton landed inside the marked area.')
            : challenge.kind === 'ferry'
            ? 'That’s how long it took to load the cars and put them on the other dock.'
            : 'That’s how long it took to pick the package up and put it on the other dock.'}
        </p>
        <button type="button" onClick={() => dismissChallenge()}>
          Done
        </button>
      </div>
    </div>
  )
}
