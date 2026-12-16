import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useCancelSliderTouch } from './sliderTouch'
import { useController } from '../input/controller'
import {
  NEUTRAL_GRAB,
  NEUTRAL_RELEASE,
  detent,
  setControlDrag,
  updateHelm,
  useHelm,
} from '../scene/boat/helm'

const MARKS: { value: number; label: string; kind: 'ahead' | 'stop' | 'astern' }[] = [
  { value: 1, label: 'FULL', kind: 'ahead' },
  { value: 0.75, label: 'HALF', kind: 'ahead' },
  { value: 0.5, label: 'SLOW', kind: 'ahead' },
  { value: 0.25, label: 'D.SLOW', kind: 'ahead' },
  { value: 0, label: 'STOP', kind: 'stop' },
  { value: -0.25, label: 'D.SLOW', kind: 'astern' },
  { value: -0.5, label: 'SLOW', kind: 'astern' },
  { value: -0.75, label: 'HALF', kind: 'astern' },
  { value: -1, label: 'FULL', kind: 'astern' },
]

function clamp01(v: number) {
  return Math.min(1, Math.max(0, v))
}

/** Knob and tick position. Inset so the handle stays inside the groove at full travel. */
function travelTop(value: number) {
  const t = (1 - value) / 2
  return `calc(14px + ${t} * (100% - 28px))`
}

function valueFromY(el: HTMLElement, clientY: number) {
  const r = el.getBoundingClientRect()
  const pad = 14
  const t = (clientY - r.top - pad) / Math.max(1, r.height - pad * 2)
  return 1 - 2 * clamp01(t)
}

function engineOrder(value: number, single = false) {
  if (single) return Math.abs(value) <= 0.02 ? 'Neutral' : `${Math.round(Math.abs(value) * 100)}% ${value > 0 ? 'ahead' : 'astern'}`
  if (Math.abs(value) < 0.125) return 'STOP'
  const mag = Math.abs(value)
  const step = mag >= 0.875 ? 'FULL' : mag >= 0.625 ? 'HALF' : mag >= 0.375 ? 'SLOW' : 'D.SLOW'
  return `${step} ${value > 0 ? 'AHEAD' : 'ASTERN'}`
}

function Slot({ side, value, single }: { side: 'port' | 'starboard'; value: number; single?: boolean }) {
  const slotRef = useRef<HTMLDivElement>(null)
  const notch = useRef(false)
  const [dragging, setDragging] = useState(false)
  useCancelSliderTouch(slotRef)

  const apply = (raw: number, release: boolean) => {
    const d = detent(raw, notch.current, NEUTRAL_GRAB, NEUTRAL_RELEASE)
    notch.current = release ? false : d.held
    const next = release && Math.abs(d.value) <= NEUTRAL_RELEASE ? 0 : d.value
    updateHelm({ [side]: next })
  }

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
    setControlDrag(side, true)
    apply(valueFromY(e.currentTarget, e.clientY), false)
  }
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    e.preventDefault()
    apply(valueFromY(e.currentTarget, e.clientY), false)
  }
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) && !dragging) return
    apply(valueFromY(e.currentTarget, e.clientY), true)
    setDragging(false)
    setControlDrag(side, false)
  }

  const label = single ? 'Outboard throttle' : side === 'port' ? 'Port engine' : 'Starboard engine'

  return (
    <div
      ref={slotRef}
      className={`throttle-slot${dragging ? ' dragging' : ''}${value === 0 ? ' in-stop' : ''}`}
      role="slider"
      aria-label={label}
      aria-valuemin={-1}
      aria-valuemax={1}
      aria-valuenow={Number(value.toFixed(2))}
      aria-valuetext={engineOrder(value, single)}
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onDoubleClick={(e) => {
        e.preventDefault()
        notch.current = false
        updateHelm({ [side]: 0 })
      }}
    >
      <div className="throttle-gate" />
      <div className={`throttle-knob ${single ? 'outboard' : side}`} style={{ top: travelTop(value) }} />
    </div>
  )
}

export function Throttles({ single }: { single: boolean }) {
  const helm = useHelm()
  const { activeThrottles, pads } = useController()
  const sticksDrive = activeThrottles && pads.length > 0

  return (
    <div id="panel-engine" role={single ? 'group' : 'tabpanel'} aria-label="Engine" aria-labelledby={single ? undefined : 'tab-engine'}>
      {sticksDrive && <div className="throttle-mode">{single ? 'Stick sets throttle' : 'Sticks are the levers'}</div>}
      <div className="throttle-dir">Ahead</div>
      <div className="throttle-body">
        {!single && <Slot side="port" value={helm.port} />}
        <div className="throttle-scale" aria-hidden="true">
          {MARKS.map((m) => (
            <div key={`${m.kind}-${m.value}`} className={`tick tick-${m.kind}`} style={{ top: travelTop(m.value) }}>
              <span>{single && !m.value ? 'NEUTRAL' : m.label}</span>
            </div>
          ))}
        </div>
        <Slot side="starboard" value={helm.starboard} single={single} />
      </div>
      <div className="throttle-dir">Astern</div>
      <div className="throttle-foot">
        {!single && <div className="throttle-name">Port</div>}
        <div className="throttle-name">{single ? engineOrder(helm.starboard, true) : 'Stbd'}</div>
      </div>
    </div>
  )
}
