import { useId, useRef, type PointerEvent } from 'react'
import { azimuthFromPointer } from '../scene/boat/pods'
import { detent, NEUTRAL_GRAB, NEUTRAL_RELEASE } from '../scene/boat/helm'
import { useCancelSliderTouch } from './sliderTouch'

type Props = {
  name: string
  azimuth: number
  heading: number
  thrust: number
  setAzimuth: (angle: number) => void
  setThrust: (value: number) => void
  onDrag?: (active: boolean) => void
}

// Leave just enough room for the grip inside the 80-unit rim.
const travel = 69
const gripHalfHeight = 9
const stops = [-1, -0.75, -0.5, -0.25, 0.25, 0.5, 0.75, 1].map(fraction =>
  <path key={fraction} transform={`translate(0 ${-fraction * travel})`}
    d="M-14 0h4 M10 0h4" stroke="#c8d3db" strokeWidth="2" pointerEvents="none" />)
const degrees = (angle: number) => -angle * 180 / Math.PI
const ticks = Array.from({ length: 48 }, (_, i) =>
  <path key={i} transform={`rotate(${7.5 * i})`} stroke="#a9becd"
    strokeWidth={i % 4 ? 1 : 2} d={i % 4 ? 'M0 -76v4' : 'M0 -76v9'} />)

/** Radius 80. The ring is stationary, the inner slider's local -Y follows the order. */
export function AzimuthDial({ name, azimuth, heading, thrust, setAzimuth, setThrust, onDrag }: Props) {
  const ref = useRef<SVGGElement>(null)
  useCancelSliderTouch(ref)
  const metal = useId()
  const drag = useRef<{ id: number; offset: number; neutral: boolean } | null>(null)
  const power = Math.round(thrust * 100)

  function slider(rotate: boolean) {
    function track(e: PointerEvent<SVGGElement>, start = false) {
      const gesture = drag.current
      if (!gesture || gesture.id !== e.pointerId) return
      const matrix = e.currentTarget.getScreenCTM()
      if (!matrix) return
      const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
      if (rotate) {
        if (Math.hypot(x, y) > 7) setAzimuth(azimuthFromPointer(x, y))
      } else {
        // Grab the handle anywhere without jumping. Pressing the exposed rail sets it directly.
        if (start && Math.abs(y + thrust * travel) <= gripHalfHeight) {
          gesture.offset = y + thrust * travel
          return
        }
        // Keep the neutral notch small enough for fine adjustments at low power.
        const next = detent((gesture.offset - y) / travel, gesture.neutral, 2 / travel, 3.5 / travel)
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
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { id: e.pointerId, offset: 0, neutral: thrust === 0 }
        onDrag?.(true)
        track(e, true)
      },
      onPointerMove: (e: PointerEvent<SVGGElement>) => track(e),
      onPointerUp: finish,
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
    </g>
    <circle r="39" fill="#304252" stroke="#8096a6" strokeWidth="2" />
    <g transform={`rotate(${degrees(azimuth)})`} role="slider" tabIndex={0}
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
      <rect x="-20" y="-35" width="40" height="70" rx="8" fill="transparent" />
      <rect x="-8" y={-travel - 8} width="16" height={2 * (travel + 8)} rx="8" fill="#09111b" stroke="#657988" />
      {stops}
      <path d="M-28 -28l5 -10 5 10Z M18 -28l5 -10 5 10Z" fill="#ffc14a" pointerEvents="none" />
      <path d="M-29 0h58" pointerEvents="none" stroke="#fff" strokeWidth="2" />
      <path d="M-25 -17h8m-4 -4v8 M-25 17h8" stroke="#e2edf4" strokeWidth="2" />
      <line y2={-travel * thrust} stroke="#ffc14a" strokeWidth="5" />
      <g transform={`translate(0 ${-travel * thrust})`}>
        <rect x="-17" y={-gripHalfHeight} width="34" height={2 * gripHalfHeight} rx="5" fill={`url(#${metal})`} stroke="#07111b" />
        <rect x="-12" y="-7" width="24" height="14" rx="3" fill="#1a2834" />
        <path d="M-8 -4H8 M-8 4H8" stroke="#485b69" />
        <path d="M-10 0H10" stroke="#ffc14a" strokeWidth="3" />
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
