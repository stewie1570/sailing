import { useId, useRef, type PointerEvent } from 'react'
import { beginAzimuthTurn } from './azimuthTurn'
import { detent, NEUTRAL_GRAB, NEUTRAL_RELEASE } from '../scene/boat/helm'
import { useCancelSliderTouch } from './sliderTouch'

type Gesture =
  | { id: number; turn: ReturnType<typeof beginAzimuthTurn> }
  | { id: number; offset: number; neutral: boolean }

type Props = {
  name: string
  azimuth: number
  heading: number
  thrust: number
  setAzimuth: (angle: number) => void
  setThrust: (value: number) => void
  snapOnRelease?: (angle: number) => number
  wideNeutral?: boolean
  onDrag?: (active: boolean) => void
}

// Keep the full travel as the grip overlaps the rim at each end.
const travel = 69
const stops = [-1, -0.75, -0.5, -0.25, 0.25, 0.5, 0.75, 1].map(fraction =>
  <path key={fraction} transform={`translate(0 ${-fraction * travel})`}
    d="M-14 0h4 M10 0h4" stroke="#c8d3db" strokeWidth="2" pointerEvents="none" />)
const degrees = (angle: number) => -angle * 180 / Math.PI
const ticks = Array.from({ length: 48 }, (_, i) =>
  <path key={i} transform={`rotate(${7.5 * i})`} stroke="#a9becd"
    strokeWidth={i % 4 ? 1 : 2} d={i % 4 ? 'M0 -76v4' : 'M0 -76v9'} />)

/** Radius 80. The ring is stationary, the inner slider's local -Y follows the order. */
export function AzimuthDial({ name, azimuth, heading, thrust, setAzimuth, setThrust, snapOnRelease, wideNeutral, onDrag }: Props) {
  const ref = useRef<SVGGElement>(null)
  useCancelSliderTouch(ref)
  const metal = useId()
  const drag = useRef<Gesture | null>(null)
  const power = Math.round(thrust * 100)
  // Half-widths in dial units. Hold neutral a little longer to absorb finger jitter.
  const grab = wideNeutral ? 7 : 2
  const release = wideNeutral ? 9 : 3.5

  function slider(rotate: boolean) {
    function position(e: PointerEvent<SVGGElement>) {
      const matrix = e.currentTarget.getScreenCTM()
      return matrix && new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    }
    function track(e: PointerEvent<SVGGElement>, released = false) {
      const gesture = drag.current
      if (!gesture || gesture.id !== e.pointerId) return
      const point = position(e)
      if (!point) return
      const { x, y } = point
      if ('turn' in gesture) {
        const next = gesture.turn(x, y, released)
        if (next !== null) setAzimuth(next)
      } else {
        const next = detent((gesture.offset - y) / travel, gesture.neutral, grab / travel, release / travel)
        gesture.neutral = next.held
        setThrust(next.value)
      }
    }
    function finish(e: PointerEvent<SVGGElement>) {
      if (drag.current?.id !== e.pointerId) return
      drag.current = null
      onDrag?.(false)
    }
    return {
      cursor: 'grab',
      onPointerDown(e: PointerEvent<SVGGElement>) {
        if (drag.current || e.button !== 0) return
        const point = position(e)
        if (!point) return
        e.preventDefault()
        const id = e.pointerId
        e.currentTarget.setPointerCapture(id)
        drag.current = rotate
          ? { id, turn: beginAzimuthTurn(azimuth, point.x, point.y, snapOnRelease) }
          : { id, offset: point.y + thrust * travel, neutral: thrust === 0 }
        onDrag?.(true)
      },
      onPointerMove: (e: PointerEvent<SVGGElement>) => track(e),
      onPointerUp(e: PointerEvent<SVGGElement>) {
        if (rotate) track(e, true)
        finish(e)
      },
      onPointerCancel: finish,
      onLostPointerCapture: finish,
    }
  }

  return <g ref={ref} textAnchor="middle" fontSize="13" fontWeight="bold"
    style={{ touchAction: 'none' }} onContextMenu={e => e.preventDefault()}>
    <defs>
      <linearGradient id={metal} x2="0" y2="1">
        <stop stopColor="#f5fafc" /><stop offset=".42" stopColor="#9cafbd" />
        <stop offset=".8" stopColor="#526777" /><stop offset="1" stopColor="#b4c6cf" />
      </linearGradient>
    </defs>
    <g role="slider" tabIndex={0} aria-label={name + ' azimuth'} aria-valuemin={0} aria-valuemax={360}
      aria-valuenow={(360 + Math.round(degrees(azimuth))) % 360}
      onKeyDown={e => {
        if (e.key === 'Home') setAzimuth(0)
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
          setAzimuth(azimuth + (e.key === 'ArrowLeft' ? 1 : -1) * Math.PI / 36)
        else return
        e.preventDefault()
      }} {...slider(true)}>
      <circle r="79" fill="#111c27" stroke={`url(#${metal})`} strokeWidth="2" />
      {ticks}
      {/* Hide labels under the rotating rail and grip. */}
      <g fill="#dae5eb" visibility={Math.abs(Math.sin(azimuth)) < 0.6 ? 'hidden' : 'visible'}>
        <text y="-52">0°</text><text y="61">180°</text>
      </g>
      <g visibility={Math.abs(Math.cos(azimuth)) < 0.45 ? 'hidden' : 'visible'}>
        <text x="-56" y="5" fill="#ff9b9b">P</text><text x="56" y="5" fill="#86d5ae">S</text>
      </g>
      <circle r="39" fill="#304252" stroke="#8096a6" strokeWidth="2" />
    </g>
    <g transform={`rotate(${degrees(azimuth)})`}>
      {/* The slot blocks clicks. Only the grip starts a throttle drag. */}
      <rect x="-8" y={-travel - 8} width="16" height={2 * (travel + 8)} rx="8" fill="#09111b" stroke="#657988" />
      {stops}
      <path d="M-39 -19l5 -10 5 10Z M29 -19l5 -10 5 10Z" fill="#ffc14a" pointerEvents="none" />
      {wideNeutral && <rect x="-35" y={-grab} width="70" height={2 * grab} rx="4"
        fill="#fff" fillOpacity="0.18" pointerEvents="none" />}
      <path d="M-35 0h70" pointerEvents="none" stroke="#fff" strokeWidth="2" />
      <path d="M-24 -23h8m-4 -4v8 M-24 23h8" pointerEvents="none" stroke="#e2edf4" strokeWidth="2" />
      <line y2={-travel * thrust} stroke="#ffc14a" strokeWidth="5" pointerEvents="none" />
      <g role="slider" tabIndex={0}
        aria-label={name + ' thrust'} aria-orientation="vertical" aria-valuenow={power}
        aria-valuemin={-100} aria-valuemax={100}
        onKeyDown={e => {
          const up = e.key === 'ArrowUp' || e.key === 'ArrowRight'
          if (e.key === 'Home') setThrust(0)
          else if (up || e.key === 'ArrowDown' || e.key === 'ArrowLeft')
            setThrust(detent(thrust + (up ? 0.1 : -0.1), false, NEUTRAL_GRAB, NEUTRAL_RELEASE).value)
          else return
          e.preventDefault()
        }} {...slider(false)}>
        <g transform={`translate(0 ${-travel * thrust})`}>
          <rect x="-29" y="-17" width="58" height="34" rx="14" fill={`url(#${metal})`} stroke="#07111b" />
          <rect x="-22" y="-13" width="44" height="26" rx="9" fill="#1a2834" />
          <path d="M-16 -8H16 M-16 8H16" stroke="#536878" strokeWidth="2" />
          <path d="M-18 0H18" stroke="#ffc14a" strokeWidth="4" />
        </g>
      </g>
    </g>
    {/* Both ends follow the physical pod, even while coasting or reversing. */}
    <g transform={`rotate(${degrees(heading)})`} fill="#7ee0ff" pointerEvents="none" aria-hidden="true">
      <path d="M-8 -71v-5a8 8 0 0 1 16 0v5Z" stroke="#081521" strokeWidth="2" strokeLinejoin="round" />
      <path d="M-4 -76a4 4 0 0 1 4 -4" stroke="white" strokeWidth="1.5" fill="none" strokeLinecap="round" />
      <g transform="translate(0 76)">
        <circle r="10" fill="#081521" />
        {[0, 120, 240].map(angle => <path key={angle} transform={`rotate(${angle})`}
          d="M-1 0C-6 -4 -4 -9 1 -9S6 -4 1 0Z" />)}
        <circle r="2.5" stroke="#081521" strokeWidth="1.5" />
      </g>
    </g>
  </g>
}
