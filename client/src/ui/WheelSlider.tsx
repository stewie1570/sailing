import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import { useVessel } from '../scene/boat/vessel'
import { RUDDER_LOCK } from '../scene/boat/dynamics'
import { OUTBOARD_LOCK } from '../scene/boat/motorDynamics'
import {
  RUDDER_GRAB,
  RUDDER_RELEASE,
  detent,
  setControlDrag,
  updateHelm,
  useHelm,
} from '../scene/boat/helm'
import { telemetry, wheelScreen } from '../scene/boat/telemetry'
import { subscribeRenderFrame } from '../scene/framePacing'
import { useCancelSliderTouch } from './sliderTouch'

/** Same cutoff as the phone-only helm layout in index.css. Tablets stay on the compact rules. */
const PHONE_HELM = '(max-width: 500px), (max-height: 500px) and (max-width: 950px)'

function clamp01(v: number) {
  return Math.min(1, Math.max(0, v))
}

function rudderFromX(el: HTMLElement, clientX: number) {
  const r = el.getBoundingClientRect()
  const t = (clientX - r.left) / Math.max(1, r.width)
  return 2 * clamp01(t) - 1
}

function rudderText(value: number, lock: number) {
  const deg = Math.abs(value) * lock * (180 / Math.PI)
  if (deg < 0.8) return 'Straight'
  return `${deg.toFixed(0)}° ${value < 0 ? 'port' : 'stbd'}`
}

function boxOf(sel: string): DOMRect | null {
  const rect = document.querySelector(sel)?.getBoundingClientRect()
  return rect && rect.width > 2 && rect.height > 2 ? rect : null
}

/**
 * On a phone the rudder sits just above the chart scale buttons, in the gap
 * between the side levers. It does not follow the wheel.
 */
function placePhoneRudder(el: HTMLDivElement, vw: number, vh: number) {
  const zoom = boxOf('.navmap-zoom')
  const track = el.querySelector('.wheel-track')
  const trackTop = track instanceof HTMLElement && track.offsetHeight > 0 ? track.offsetTop : 4
  const trackH = track instanceof HTMLElement && track.offsetHeight > 0 ? track.offsetHeight : 20
  const zoomTop = zoom ? zoom.top : vh - 46
  const elementTop = Math.max(8, zoomTop - 8 - trackTop - trackH)

  const slots = [...document.querySelectorAll('.throttle-slot')]
    .map((node) => node.getBoundingClientRect())
    .filter((rect) => rect.width > 2 && rect.height > 2)
  let leftLimit = 8
  let rightLimit = vw - 8
  for (const rect of slots) {
    if (rect.left + rect.width / 2 < vw / 2) leftLimit = Math.max(leftLimit, rect.right + 10)
    else rightLimit = Math.min(rightLimit, rect.left - 10)
  }
  const sailing = boxOf('.throttles.mode-sailing')
  if (sailing && sailing.bottom > elementTop + 4) {
    if (sailing.left + sailing.width / 2 >= vw / 2) rightLimit = Math.min(rightLimit, sailing.left - 10)
    else leftLimit = Math.max(leftLimit, sailing.right + 10)
  }
  const room = Math.max(0, rightLimit - leftLimit)
  const want = zoom && zoom.width > 2 ? zoom.width : Math.min(300, vw - 16)
  const width = room >= 120 ? Math.min(want, room) : Math.max(120, Math.min(want, vw - 16))
  let x = zoom ? zoom.left + zoom.width / 2 : vw / 2
  const half = width / 2
  const lo = leftLimit + half
  const hi = rightLimit - half
  x = lo <= hi ? Math.min(hi, Math.max(lo, x)) : vw / 2

  el.style.width = `${Math.round(width)}px`
  el.style.transform = `translate3d(${Math.round(x - half)}px, ${Math.round(elementTop)}px, 0)`
  el.style.opacity = '1'
}

/** Centre of the visible bar, not of the box around it. */
function trackMid(el: HTMLElement) {
  const track = el.querySelector('.wheel-track')
  if (!(track instanceof HTMLElement)) return el.offsetHeight / 2 || 22
  return track.offsetTop + track.offsetHeight / 2
}

/**
 * Semi-transparent slider across the steering wheel. Centre is amidships:
 * the rudder lies parallel with the hull. Dragging left is port helm.
 */
export function WheelSlider() {
  const vessel = useVessel()
  const ferry = vessel === 'ferry'
  const helm = useHelm()
  // Only redraw the slider for visible changes, without updating the helm store.
  const rudder = useSyncExternalStore(subscribeRenderFrame, () =>
    helm.heldYaw === null ? helm.rudder : Math.round(telemetry.rudder * 100) / 100,
  )
  const rootRef = useRef<HTMLDivElement>(null)
  const notch = useRef(false)
  const pointer = useRef<number | null>(null)
  const [dragging, setDragging] = useState(false)
  useCancelSliderTouch(rootRef)

  useEffect(() => {
    if (ferry) return
    const media = window.matchMedia(PHONE_HELM)
    let isPhone = media.matches
    let cachedTrackMid = -1
    let lastWidth = ''
    let lastTransform = ''
    let lastOpacity = ''
    let lastPhoneCheck = -Infinity
    let cachedObstacles: DOMRect[] = []
    let cachedSpeed: DOMRect | null = null
    let lastObstacleCheck = -Infinity

    const applyStyle = (el: HTMLDivElement, width: string, transform: string, opacity: string) => {
      if (width !== lastWidth) {
        lastWidth = width
        el.style.width = width
      }
      if (transform !== lastTransform) {
        lastTransform = transform
        el.style.transform = transform
      }
      if (opacity !== lastOpacity) {
        lastOpacity = opacity
        el.style.opacity = opacity
      }
    }

    const update = (now: number, force = false) => {
      const el = rootRef.current
      if (!el) return
      // Check each frame, including on phones where layout runs less often.
      if (!wheelScreen.facingForward) {
        if (!el.hidden) el.hidden = true
        if (pointer.current !== null) {
          if (el.hasPointerCapture(pointer.current)) el.releasePointerCapture(pointer.current)
          pointer.current = null
          notch.current = false
          setDragging(false)
          setControlDrag('rudder', false)
        }
        return
      }
      if (el.hidden) {
        el.hidden = false
        force = true
      }
      const vw = window.innerWidth
      const vh = window.innerHeight
      if (isPhone) {
        // Phone rudder is anchored to HUD controls, not the 3D wheel.
        if (!force && now - lastPhoneCheck < 250) return
        lastPhoneCheck = now
        placePhoneRudder(el, vw, vh)
        lastWidth = el.style.width
        lastTransform = el.style.transform
        lastOpacity = el.style.opacity
        return
      }
      if (cachedTrackMid < 0 || force) cachedTrackMid = trackMid(el)
      const w = wheelScreen
      const compact = vw <= 720 || vh <= 520
      const radius = w.radius > 4 ? w.radius : compact ? 28 : 36
      const cap = compact ? Math.min(136, vw * 0.38) : 460
      const floor = compact ? Math.min(92, cap) : 168
      const diameter = Math.max(floor, Math.min(cap, radius * (compact ? 1.35 : 2.05)))
      let x = w.x
      let y = w.y
      let onWheel = w.visible && Number.isFinite(x) && Number.isFinite(y)
      if (!onWheel || x < -120 || y < -120 || x > vw + 120 || y > vh + 120) {
        onWheel = false
        x = vw * (compact ? 0.34 : 0.5)
        y = vh - (compact ? 118 : 78)
      }
      const half = diameter / 2
      x = Math.min(vw - half - 10, Math.max(half + 10, x))
      // At the motorboat helm the hub can drop behind the desktop control hint.
      const bottom = vessel === 'motor' && vw > 980 ? 78 : 28
      y = Math.min(vh - bottom, Math.max(28, y))
      if (compact) {
        if (force || now - lastObstacleCheck >= 250) {
          lastObstacleCheck = now
          cachedObstacles = ['.throttles', '.navmap'].map(boxOf).filter((rect): rect is DOMRect => !!rect)
          const phone = vw <= 500 || (vh <= 500 && vw <= 950)
          cachedSpeed = phone ? boxOf('.hud-speed') : null
        }
        const obstacles = cachedObstacles
        const speed = cachedSpeed
        const blocked = speed ? [...obstacles, speed] : obstacles
        const hits = (cx: number, cy: number, rect: DOMRect) => {
          const top = cy - 22
          const bottom = top + 48
          const left = cx - half
          const right = cx + half
          return right > rect.left + 2 && left < rect.right - 2 && bottom > rect.top + 2 && top < rect.bottom - 2
        }
        const hitsAny = (cx: number, cy: number) => blocked.some((rect) => hits(cx, cy, rect))
        const clamp = (cx: number, cy: number) => ({
          x: Math.min(vw - half - 8, Math.max(half + 8, cx)),
          y: Math.min(vh - 28, Math.max(36, cy)),
        })
        if (hitsAny(x, y)) {
          const spots: [number, number][] = []
          if (speed) spots.push([x, speed.top - 28], [speed.left - 8 - half, y], [speed.right + 8 + half, y])
          for (const rect of obstacles) {
            spots.push([rect.left - 8 - half, y], [rect.right + 8 + half, y], [x, rect.top - 28])
            spots.push([rect.left - 8 - half, rect.top - 28], [rect.right + 8 + half, rect.top - 28])
          }
          for (const [cx, cy] of spots) {
            const next = clamp(cx, cy)
            if (!hitsAny(next.x, next.y)) {
              x = next.x
              y = next.y
              break
            }
          }
        }
        const parked = clamp(x, y)
        x = parked.x
        y = parked.y
      }
      const nextWidth = `${Math.round(diameter * 2) / 2}px`
      const tx = Math.round((x - half) * 2) / 2
      const ty = Math.round((y - cachedTrackMid) * 2) / 2
      applyStyle(el, nextWidth, `translate3d(${tx}px, ${ty}px, 0)`, onWheel ? '1' : '0.92')
    }

    const onLayout = () => {
      isPhone = media.matches
      cachedTrackMid = -1
      update(performance.now(), true)
    }
    media.addEventListener('change', onLayout)
    window.addEventListener('resize', onLayout)
    update(performance.now(), true)
    const unsubscribe = subscribeRenderFrame((now) => update(now, false))
    return () => {
      unsubscribe()
      media.removeEventListener('change', onLayout)
      window.removeEventListener('resize', onLayout)
    }
  }, [ferry, vessel])

  const apply = (raw: number, release: boolean) => {
    const d = detent(raw, notch.current, RUDDER_GRAB, RUDDER_RELEASE)
    notch.current = release ? false : d.held
    const next = release && Math.abs(d.value) <= RUDDER_RELEASE ? 0 : d.value
    updateHelm({ rudder: next })
  }

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    if (pointer.current !== null) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pointer.current = e.pointerId
    setDragging(true)
    setControlDrag('rudder', true)
    apply(rudderFromX(e.currentTarget, e.clientX), false)
  }
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    e.preventDefault()
    apply(rudderFromX(e.currentTarget, e.clientX), false)
  }
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pointer.current !== e.pointerId) return
    pointer.current = null
    apply(rudderFromX(e.currentTarget, e.clientX), true)
    setDragging(false)
    setControlDrag('rudder', false)
  }

  const left = `${((rudder + 1) / 2) * 100}%`
  if (ferry) return null

  return (
    <div
      ref={rootRef}
      className={`wheel-slider${dragging ? ' dragging' : ''}`}
      role="slider"
      aria-label={vessel === 'motor' ? 'Outboard steering' : 'Rudder'}
      aria-valuemin={-1}
      aria-valuemax={1}
      aria-valuenow={Number(rudder.toFixed(2))}
      aria-valuetext={rudderText(rudder, vessel === 'motor' ? OUTBOARD_LOCK : RUDDER_LOCK)}
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      <div className="wheel-readout">{rudderText(rudder, vessel === 'motor' ? OUTBOARD_LOCK : RUDDER_LOCK)}</div>
      <div className="wheel-track">
        <span className="wheel-end">Port</span>
        <span className="wheel-zero" />
        <span className="wheel-end wheel-end-stbd">Stbd</span>
        <div className="wheel-thumb" style={{ left }} />
      </div>
    </div>
  )
}
