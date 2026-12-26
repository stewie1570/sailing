import { useMediaQuery } from './useMediaQuery'
import { useEffect, useReducer, useState, type PointerEvent } from 'react'
import { ControllerButton } from './ControllerButton'
import { ControllerSetup } from './ControllerSetup'
import { useControllerLoop } from '../input/controller'
import { actual, allStop, bridge, bridgeCamera, cradle, dive, setAzimuth, stick, sub, toggleCourse, toggleDepth } from '../scene/boat/expeditionControls'
import { HOLD_SECONDS, PICKUP_RADIUS } from '../scene/boat/cradle'
import { triton } from '../scene/boat/expeditionDynamics'
import { formatHeading, telemetry } from '../scene/boat/telemetry'
import type { ExpeditionKind } from '../scene/boat/vessel'
import { getChallenge } from '../scene/challenge'
import { LANDING_RADIUS } from '../scene/yachtChallenge'
import { subscribeRenderFrame } from '../scene/framePacing'
import './expedition.css'

const port = '#ff9b9b', stbd = '#86d5ae', readout = '#92d9ff'
const limit = (v: number) => Math.abs(v) < 0.065 ? 0 : Math.max(-1, Math.min(1, v))
const percent = (v: number) => Math.round(v * 100) + '%'
const degrees = (az: number) => (360 - Math.round(az * 180 / Math.PI)) % 360

function drag(move: (x: number, y: number) => void, release?: () => void) {
  function track(e: PointerEvent<SVGGElement>) {
    const g = e.currentTarget
    if (!g.hasPointerCapture(e.pointerId)) return
    const matrix = g.getScreenCTM()
    if (!matrix) return
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    move(p.x, p.y)
  }
  return {
    onPointerDown(e: PointerEvent<SVGGElement>) {
      e.currentTarget.setPointerCapture(e.pointerId)
      track(e)
    },
    onPointerMove: track, onLostPointerCapture: release,
  }
}

function Button({ x, y, w, label, onClick, active, fill = '#293d4b' }: {
  x: number; y: number; w: number; label: string; onClick: () => void; active?: boolean; fill?: string
}) {
  return <g role="button" tabIndex={0} aria-label={label} aria-pressed={active} onClick={onClick}
    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } }}>
    <rect x={x} y={y} width={w} height="31" rx="5" fill={active ? '#117666' : fill} stroke={active ? stbd : '#658299'} />
    <text x={x + w / 2} y={y + 19} fontWeight="bold">{label}</text>
  </g>
}

function Lever({ x, y, name, value, set, response, horizontal = false, span = 46, spring = false }: {
  x: number; y: number; name: string; value: number; set: (n: number) => void
  response: number; horizontal?: boolean; span?: number; spring?: boolean
}) {
  return <g transform={`translate(${x} ${y})`} role="slider" aria-label={name} tabIndex={0}
    aria-orientation={horizontal ? 'horizontal' : 'vertical'} aria-valuenow={Math.round(value * 100)}
    aria-valuemin={-100} aria-valuemax={100}
    onKeyDown={e => {
      const up = e.key === 'ArrowUp' || e.key === 'ArrowRight'
      if (up || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'Home') {
        e.preventDefault()
        set(e.key === 'Home' ? 0 : limit(value + (up ? 0.1 : -0.1)))
      }
    }}
    onKeyUp={() => { if (spring) set(0) }}
    {...drag((dx, dy) => set(limit((horizontal ? dx : -dy) / span)), spring ? () => set(0) : undefined)}>
    <g transform={horizontal ? 'rotate(90)' : undefined}>
      <rect x="-26" y={-span - 10} width="52" height={span * 2 + 20} fill="transparent" />
      <rect x="-7" y={-span} width="14" height={span * 2} rx="7" fill="#111820" stroke="#738391" />
      <path d="M-21 0H21" stroke="#aebfce" />
      {spring ? <>
        <line y2={-span * value} stroke="#bccad6" strokeWidth="7" />
        <rect x="-19" y={-span * value - 9} width="38" height="18" rx="5" fill={readout} />
        <rect x="-14" y={-span * value - 9} width="28" height="18" rx="2" fill="#354352" stroke="#bccad6" />
      </> : <rect x="-15" y={-span * value - 10} width="30" height="20" rx="5" fill="#8d9dab" stroke="#c4d0da" />}
      <circle cx={spring ? -25 : -20} cy={-span * response} r="3.5" fill={readout} />
    </g>
  </g>
}

function Bridge({ compact }: { compact: boolean }) {
  const dialAngle = degrees(bridge.az)
  return <>
    <g fill="none" stroke="#536473">
      {compact ? <path d="M8 166H352 M208 8V160 M180 172V232" /> : <>
        <rect x="11" y="11" width="164" height="185" rx="8" />
        <rect x="184" y="11" width="165" height="185" rx="8" />
        <rect x="11" y="204" width="338" height="169" rx="8" />
      </>}
    </g>
    {(['port', 'starboard', 'pod'] as const).map((key, i) => {
      const pod = key === 'pod'
      const x = compact ? 39 + i * 66 : pod ? 65 : 52 + i * 81
      const y = compact ? 82 : pod ? 295 : 105
      const name = pod ? 'Azipod thrust' : i ? 'Starboard main' : 'Port main'
      const title = pod ? 'AZIPOD' : i ? 'STBD MAIN' : 'PORT MAIN'
      return <g key={key} transform={`translate(${x} ${y})`}>
        <text y={compact ? -62 : -74} fill={pod ? undefined : i ? stbd : port} fontWeight="bold">{title}</text>
        <text y={compact ? -47 : -57}>AHEAD</text>
        <Lever x={0} y={0} span={compact ? 36 : 46} name={name} value={bridge[key]}
          set={v => { bridge[key] = v }} response={actual[key]} />
        <text y={compact ? 57 : 63}>ASTERN</text>
        <text x={pod && !compact ? 52 : 0} y={compact ? 74 : pod ? 4 : 80} fill={readout}>{percent(actual[key])}</text>
      </g>
    })}
    {(['bow', 'rudder'] as const).map((key, i) => {
      const x = compact ? 90 + i * 180 : 266
      const y = compact ? 205 : 65 + i * 87
      return <g key={key} transform={`translate(${x} ${y})`}>
        <text y={compact ? -25 : -34} fontWeight="bold">{i ? 'RUDDERS' : 'BOW THRUSTER'}</text>
        <Lever x={0} y={0} name={i ? 'Rudder helm' : 'Bow thruster'} horizontal span={57} value={bridge[key]}
          set={v => { bridge[key] = v }} response={actual[key]} />
        <text x="-53" y={compact ? 25 : 33} fill={port}>PORT</text>
        <text x="53" y={compact ? 25 : 33} fill={stbd}>STBD</text>
        <text y={compact ? 25 : 33} fill={readout}>{i ? Math.round(35 * actual.rudder) + '°' : percent(actual.bow)}</text>
      </g>
    })}
    <g transform={compact ? 'translate(282 74)' : 'translate(244 280)'} role="slider" tabIndex={0} aria-label="Azipod azimuth"
      aria-valuemin={0} aria-valuemax={360} aria-valuenow={dialAngle}
      onKeyDown={e => {
        if (e.key === 'Home') setAzimuth(0)
        else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          setAzimuth(bridge.az + (e.key === 'ArrowLeft' ? 1 : -1) * Math.PI / 36)
        }
      }}
      {...drag((x, y) => { if (Math.hypot(x, y) > 7) setAzimuth(Math.atan2(-x, -y)) })}>
      <circle r="62" fill="#111820" stroke="#738391" strokeWidth="2" />
      {Array.from({ length: 24 }, (_, i) => <path key={i} transform={`rotate(${15 * i})`}
        stroke="#98aab9" d={i % 6 ? 'M0 -61v5' : 'M0 -61v10'} />)}
      <text y="-37">0°</text><text y="45">180°</text>
      <text x="-43" y="4" fill={port}>P</text><text x="43" y="4" fill={stbd}>S</text>
      <path transform={`rotate(${dialAngle})`} d="M-6 -62L0 -50 6 -62Z" fill="white" />
      <path transform={`rotate(${-actual.az * 180 / Math.PI})`} d="M-5 7L0 -34 5 7Z" fill={readout} />
      <circle r="5" fill="#8497a9" stroke="white" />
    </g>
    <text x={compact ? 282 : 244} y={compact ? 156 : 360}>SET {dialAngle}°<tspan fill={readout}> · ACTUAL {degrees(actual.az)}°</tspan></text>
  </>
}

function DivePanel() {
  const reach = 33 / Math.max(1, Math.hypot(dive.ahead, dive.turn))
  const x = dive.turn * reach, y = -dive.ahead * reach
  return <>
    <g fill="none" stroke="#495666">
      <rect x="12" y="12" width="201" height="183" rx="8" />
      <rect x="221" y="12" width="127" height="183" rx="8" />
      <rect x="12" y="203" width="336" height="96" rx="8" />
    </g>
    <g fontWeight="bold">
      <text x="112" y="30">HORIZONTAL MANEUVERING</text>
      <text x="284" y="30">VERTICAL THRUST</text>
      <text x="180" y="221">BALLAST CONTROL</text>
    </g>
    <g transform="translate(112 114)" role="group" aria-label="Horizontal joystick"
      {...drag((x, y) => stick(-y / 39, x / 39), () => stick(0, 0))}>
      <circle r="48" fill="#131c25" stroke="#758799" strokeWidth="2" />
      <path d="M0 -47 V47 M-47 0 H47" stroke="#647482" strokeDasharray="3 4" />
      <circle r="31" fill="#354352" stroke="#697b8b" />
      <circle r="7" fill="none" stroke="#b6e8ef" strokeDasharray="2 2" />
      <line x2={x} y2={y} stroke="#bccad6" strokeWidth="10" />
      <g transform={`translate(${x} ${y})`}>
        <circle r="20" fill="#354352" stroke="#bccad6" strokeWidth="3" />
        <circle r="10" fill="#ffb342" />
      </g>
    </g>
    <text x="112" y="54">FORWARD</text><text x="112" y="180">REVERSE</text>
    <text x="37" y="108">TURN</text><text x="37" y="121" fill={port}>PORT</text>
    <text x="184" y="108">TURN</text><text x="184" y="121" fill={stbd}>STBD</text>
    <Lever x={285} y={114} name="Vertical thrust" value={dive.up} set={v => { dive.up = v }} response={sub.lift} spring />
    <text x="285" y="56">ASCEND</text><text x="313" y="118">0</text><text x="285" y="179">DESCEND</text>
    <Button x={24} y={235} w={91} label="FLOOD" fill="#1d506e" active={dive.ballast === 1} onClick={() => { dive.ballast = 1 }} />
    <Button x={123} y={235} w={113} label="HOLD" active={!dive.ballast} onClick={() => { dive.ballast = 0 }} />
    <Button x={244} y={235} w={92} label="BLOW" fill="#206354" active={dive.ballast === -1} onClick={() => { dive.ballast = -1 }} />
    <rect x="105" y="278" width="150" height="6" rx="3" fill="#536473" />
    <rect x="105" y="278" width={150 * sub.ballast / triton.variable} height="6" rx="3" fill="#38bdf8" />
    <path d="M180 276v10" stroke="white" />
    <text x="180" y="295" fontSize="9" fill="#adc1d4">VARIABLE BALLAST LEVEL · {Math.round(sub.ballast)} kg</text>
    <Button x={12} y={307} w={164} label={dive.depthTarget === null ? 'HOLD DEPTH' : 'HOLD DEPTH · ' + dive.depthTarget.toFixed(1) + ' m'}
      active={dive.depthTarget !== null} onClick={toggleDepth} />
    <Button x={184} y={307} w={164} label={dive.headingTarget === null ? 'HOLD HEADING' : 'HOLD HEADING · ' + formatHeading(dive.headingTarget)}
      active={dive.headingTarget !== null} onClick={toggleCourse} />
    <rect x="12" y="344" width="336" height="25" rx="5" fill="#111820" stroke="#495666" />
    <text x="26" y="360" textAnchor="start" fill={readout}>DEPTH: {sub.depth.toFixed(1)} m</text>
    <text x="334" y="360" textAnchor="end" fill={readout}>VERTICAL SPEED: {(-sub.down).toFixed(1)} m/s</text>
  </>
}

function BridgeViews() {
  return <div className="expedition-bar bridge-views" role="group" aria-label="Bridge view">
    {([['outside', 'Outside'], ['port', 'Port wing'], ['center', 'Center'], ['starboard', 'Starboard wing']] as const)
      .map(([view, label]) => <button key={view}
        aria-label={label}
        aria-pressed={bridgeCamera.active === view}
        onClick={() => { bridgeCamera.request = view }}>
        <span>{label}</span>
        <span className="short-view">{view === 'starboard' ? 'Stbd' : view === 'port' ? 'Port' : label}</span>
      </button>)}
  </div>
}

function tenderHint() {
  if (cradle.hold > 0) return 'Pickup in ' + Math.ceil(HOLD_SECONDS - cradle.hold) + ' s'
  const run = getChallenge().yacht
  if (run?.phase === 'dive') {
    const distance = Math.hypot(run.site.x - telemetry.x, run.site.z - telemetry.z)
    return distance <= LANDING_RADIUS ? 'Inside ring · Descend to land' : `Gold ring · ${Math.ceil(distance)} m`
  }
  if (!cradle.armed) return 'Exit circle or dive past 1\u00a0m'
  if (cradle.distance > PICKUP_RADIUS) {
    const bearing = Math.atan2(cradle.home.x - telemetry.x, cradle.home.z - telemetry.z)
    return `Pickup · ${Math.round(cradle.distance)} m · ${formatHeading(bearing)}`
  }
  if (sub.depth > 0.1) return 'Surface inside the circle'
  if (dive.ahead || dive.turn) return 'Center joystick for pickup'
  if (dive.up || Math.abs(sub.lift) >= 0.01) return 'Idle vertical thrust for pickup'
  if (dive.headingTarget !== null && Math.max(Math.abs(sub.port), Math.abs(sub.starboard)) >= 0.01) return 'Release heading hold'
  return 'Stay still for pickup'
}

export function ExpeditionPanel({ kind }: { kind: ExpeditionKind }) {
  const [editing, setEditing] = useState(false)
  const lifting = cradle.phase === 'launching' || cradle.phase === 'recovering'
  useControllerLoop(kind, editing || lifting)
  const [, refresh] = useReducer(n => n + 1, 0)
  const [collapsed, collapse] = useState(false)
  const yacht = kind === 'eclipse'
  const shortScreen = useMediaQuery('(max-height: 500px), (max-width: 500px) and (max-height: 740px)')
  const compact = yacht && shortScreen
  const height = compact ? 240 : 384
  useEffect(() => {
    let previous = 0
    return subscribeRenderFrame(now => {
      if (now - previous >= 65) { refresh(); previous = now }
    })
  }, [])
  if (lifting) return <div className="expedition lift-status" role="status">
    Eclipse anchored · {cradle.phase === 'launching' ? 'Launching Triton' : 'Recovering Triton'}
    <progress max={1} value={cradle.phase === 'launching' ? cradle.travel : 1 - cradle.travel} />
  </div>
  return <section className={`expedition ${kind}${compact ? ' compact-bridge' : ''}`}
    data-view={yacht ? bridgeCamera.active : undefined} onPointerDown={() => refresh()} onClick={() => refresh()}>
    <div className="expedition-bar">
      {yacht && <button className="launch" disabled={!!cradle.reason}
        onClick={() => { cradle.requested = true }}>{cradle.reason || 'Launch Triton'}</button>}
      {!yacht && <span className="pickup-info">
        <span className="anchor-status">Eclipse anchored</span>
        {tenderHint()}
      </span>}
      {yacht && <button onClick={allStop}>All stop</button>}
      <ControllerButton open={editing} onOpen={() => setEditing(true)} />
      <button aria-expanded={!collapsed} onClick={() => collapse(!collapsed)}>
        {yacht ? 'Eclipse' : 'Triton'} {collapsed ? '+' : '−'}
      </button>
    </div>
    {editing && <ControllerSetup kind={kind} onClose={() => setEditing(false)} />}
    {yacht && <BridgeViews />}
    {!collapsed && <svg viewBox={`0 0 360 ${height}`} aria-label={yacht ? 'Eclipse bridge' : 'Triton controls'}>
      <rect x="2" y="2" width="356" height={height - 4} rx="14" fill="none" stroke="#66707c" />
      {yacht ? <Bridge compact={compact} /> : <DivePanel />}
    </svg>}
  </section>
}
