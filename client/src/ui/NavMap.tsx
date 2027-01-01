import { PHONE_HELM, useMediaQuery } from './useMediaQuery'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { ShipMessage } from '../net/protocol'
import { eachFreshShip, useSession } from '../net/session'
import { openAis, setAisChartWide, useAisMail } from '../net/aisMail'
import { formatHeading, formatKnots, propulsionLabel, telemetry } from '../scene/boat/telemetry'
import { LANDING_RADIUS, LAUNCH_RADIUS } from '../scene/yachtChallenge'
import { berthEnds, getChallenge, packageWorld } from '../scene/challenge'
import { HARBOR_LIMITS, harborPieces, type HarborPiece } from '../scene/harborLayout'
import { cradle } from '../scene/boat/expeditionControls'
import { getVessel } from '../scene/boat/vessel'
import { compassPoint, getWind, MS_TO_KN, windFromDegrees } from '../scene/boat/wind'
import { subscribeRenderFrame } from '../scene/framePacing'
import {
  chartFrame,
  chartScrollTo,
  chartViewOf,
  noGoBoundaryPoint,
  noGoSector,
  sailingSector,
  type ChartSpan,
} from './chartFrame'
import { useCancelSliderTouch } from './sliderTouch'

interface ChartMeta {
  name: string
  metersPerPixel: number
  image: { width: number; height: number }
  worldSize: [number, number]
  buoys: { type: 'port' | 'starboard'; x: number; z: number }[]
  harbors: { name: string; x: number; z: number }[]
}

function buoyRadius(span: ChartSpan) {
  if (span === 'near') return 3
  if (span === 'mid') return 2.5
  return 2
}

/** How close the pointer must be, in CSS pixels, to count as over another boat. */
const SHIP_HIT = 18


interface ChartShip {
  ship: ShipMessage
  x: number
  y: number
}

/** Size the scroll sheet to the whole chart. A scrollbar can shrink the frame, so measure twice. */
function fitSheet(
  scroll: HTMLElement,
  sheet: HTMLElement,
  worldW: number,
  worldH: number,
  span: ChartSpan,
) {
  let viewW = scroll.clientWidth
  let viewH = scroll.clientHeight
  let frame = chartFrame(span, worldW, worldH, viewW, viewH)
  sheet.style.width = `${frame.sheetW}px`
  sheet.style.height = `${frame.sheetH}px`
  const nextW = scroll.clientWidth
  const nextH = scroll.clientHeight
  if (Math.abs(nextW - viewW) > 1 || Math.abs(nextH - viewH) > 1) {
    viewW = nextW
    viewH = nextH
    frame = chartFrame(span, worldW, worldH, viewW, viewH)
    sheet.style.width = `${frame.sheetW}px`
    sheet.style.height = `${frame.sheetH}px`
  }
  return { ...frame, viewW, viewH }
}

/**
 * North-up aerial chart. Lake, Mid, and Near set the scale. The frame scrolls
 * over the whole chart, so any part of the lake can be brought into view.
 * Until you scroll, Mid and Near stay centred on the boat. A shared room also
 * plots the other boats. Hover one for her speed and whether she is under
 * engine, sail, or both. On a tablet or desktop, Expand grows the chart to a
 * little under half the screen height, at most square. Phones have no
 * Expand control; the chart already fills the space above the scale row.
 */
export function NavMap() {
  const session = useSession()
  const shared = session.role === 'host' || session.role === 'guest'
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLSpanElement>(null)
  const readRef = useRef<HTMLSpanElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const tipNameRef = useRef<HTMLElement>(null)
  const tipSpeedRef = useRef<HTMLElement>(null)
  const tipDriveRef = useRef<HTMLElement>(null)
  const [span, setSpan] = useState<ChartSpan>('lake')
  const [wide, setWide] = useState(false)
  const [open, setOpen] = useState(false)
  const phone = useMediaQuery(PHONE_HELM)
  const chartOn = !phone || open
  const grown = wide && !phone
  const spanRef = useRef<ChartSpan>('lake')
  const sharedRef = useRef(false)
  const pointerRef = useRef<{ x: number; y: number } | null>(null)
  const heldRef = useRef<ChartShip | null>(null)
  const stickRef = useRef(false)
  const followRef = useRef(true)
  const dragOnRef = useRef(false)
  const pinnedRef = useRef({ left: 0, top: 0 })
  const frameRef = useRef({ mpp: 0, sheetW: 0, sheetH: 0, viewW: 0, viewH: 0 })
  const requestDrawRef = useRef<() => void>(() => {})
  const mail = useAisMail()
  useCancelSliderTouch(scrollRef)

  useEffect(() => {
    spanRef.current = span
    followRef.current = true
    requestDrawRef.current()
  }, [span])

  useEffect(() => {
    sharedRef.current = shared
    requestDrawRef.current()
  }, [shared])

  useEffect(() => {
    setAisChartWide(shared && grown && chartOn)
    requestDrawRef.current()
    return () => setAisChartWide(false)
  }, [shared, grown, chartOn])

  useEffect(() => {
    const canvas = canvasRef.current
    const scroll = scrollRef.current
    const sheet = sheetRef.current
    if (!canvas || !scroll || !sheet) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let dead = false
    let meta: ChartMeta | null = null
    let lastDrawAt = -Infinity
    let pendingRaf = 0
    let fitSpan: ChartSpan | null = null
    let fitViewW = -1
    let fitViewH = -1
    let fitMeta: ChartMeta | null = null
    let lastSheetW = ''
    let lastSheetH = ''
    let lastCanvasLeft = ''
    let lastCanvasTop = ''
    let lastCanvasW = ''
    let lastCanvasH = ''
    let lastReadText = ''
    let lastTitleText = ''

    const scheduleDraw = () => {
      if (dead || pendingRaf) return
      pendingRaf = requestAnimationFrame((now) => {
        pendingRaf = 0
        if (!dead) draw(now)
      })
    }
    requestDrawRef.current = scheduleDraw

    let chartFailed = false
    const onChartError = () => {
      chartFailed = true
      scheduleDraw()
    }
    const img = new Image()
    img.onerror = onChartError
    img.onload = scheduleDraw
    img.src = '/map/chart.jpg'
    fetch('/map/mapdata.json')
      .then((r) => {
        if (!r.ok) throw new Error('Chart unavailable')
        return r.json() as Promise<ChartMeta>
      })
      .then((j) => {
        if (!dead) {
          meta = j
          scheduleDraw()
        }
      })
      .catch(onChartError)

    const pieces = harborPieces()
    const draw = (now: number) => {
      lastDrawAt = now
      let cssW = scroll.clientWidth
      let cssH = scroll.clientHeight
      if (cssW < 2 || cssH < 2) {
        if (tipRef.current) tipRef.current.hidden = true
        return
      }
      let windowM = { cx: 0, cz: 0, widthM: 0, heightM: 0 }
      const imgReady = img.complete && img.naturalWidth > 0 && meta !== null
      if (imgReady && meta) {
        const worldW = meta.worldSize[0]
        const worldH = meta.worldSize[1]
        const prevFrame = frameRef.current
        const needFit =
          fitMeta !== meta ||
          fitSpan !== spanRef.current ||
          fitViewW !== cssW ||
          fitViewH !== cssH ||
          prevFrame.mpp <= 0
        const laid = needFit
          ? fitSheet(scroll, sheet, worldW, worldH, spanRef.current)
          : prevFrame
        if (needFit) {
          fitMeta = meta
          fitSpan = spanRef.current
          fitViewW = laid.viewW
          fitViewH = laid.viewH
        }
        cssW = laid.viewW
        cssH = laid.viewH
        const sizeChanged =
          prevFrame.mpp <= 0 ||
          Math.abs(prevFrame.mpp - laid.mpp) > 1e-6 ||
          Math.abs(prevFrame.sheetW - laid.sheetW) > 1 ||
          Math.abs(prevFrame.sheetH - laid.sheetH) > 1 ||
          prevFrame.viewW !== cssW ||
          prevFrame.viewH !== cssH
        if (!dragOnRef.current && (followRef.current || sizeChanged)) {
          let cx = 0
          let cz = 0
          if (!followRef.current && prevFrame.mpp > 0) {
            const prev = chartViewOf(scroll.scrollLeft, scroll.scrollTop, worldW, worldH, prevFrame.mpp, prevFrame.viewW, prevFrame.viewH)
            cx = prev.cx
            cz = prev.cz
          } else if (spanRef.current !== 'lake' && telemetry.ready) {
            cx = telemetry.x
            cz = telemetry.z
          }
          const dest = chartScrollTo(cx, cz, worldW, worldH, laid.mpp, laid.sheetW, laid.sheetH, cssW, cssH)
          if (Math.abs(scroll.scrollLeft - dest.left) > 0.5 || Math.abs(scroll.scrollTop - dest.top) > 0.5) {
            pinnedRef.current = dest
            scroll.scrollLeft = dest.left
            scroll.scrollTop = dest.top
          }
        }
        frameRef.current = { mpp: laid.mpp, sheetW: laid.sheetW, sheetH: laid.sheetH, viewW: cssW, viewH: cssH }
        windowM = chartViewOf(scroll.scrollLeft, scroll.scrollTop, worldW, worldH, laid.mpp, cssW, cssH)
      } else {
        const nextW = `${cssW}px`
        const nextH = `${cssH}px`
        if (nextW !== lastSheetW) {
          lastSheetW = nextW
          sheet.style.width = nextW
        }
        if (nextH !== lastSheetH) {
          lastSheetH = nextH
          sheet.style.height = nextH
        }
      }
      // The sheet is the whole chart. Keep the canvas on the bit currently in the frame.
      const nextLeft = `${scroll.scrollLeft}px`
      const nextTop = `${scroll.scrollTop}px`
      const nextCW = `${cssW}px`
      const nextCH = `${cssH}px`
      if (nextLeft !== lastCanvasLeft) {
        lastCanvasLeft = nextLeft
        canvas.style.left = nextLeft
      }
      if (nextTop !== lastCanvasTop) {
        lastCanvasTop = nextTop
        canvas.style.top = nextTop
      }
      if (nextCW !== lastCanvasW) {
        lastCanvasW = nextCW
        canvas.style.width = nextCW
      }
      if (nextCH !== lastCanvasH) {
        lastCanvasH = nextCH
        canvas.style.height = nextCH
      }
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const bw = Math.floor(cssW * dpr)
      const bh = Math.floor(cssH * dpr)
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw
        canvas.height = bh
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (!imgReady || !meta) {
        ctx.fillStyle = '#16324a'
        ctx.fillRect(0, 0, cssW, cssH)
        if (chartFailed) {
          ctx.fillStyle = '#e8eef4'
          ctx.font = '14px sans-serif'
          ctx.fillText('Chart unavailable. Check your connection.', 12, 26, cssW - 24)
        }
        if (tipRef.current) tipRef.current.hidden = true
        return
      }

      const srcMpp = meta.metersPerPixel
      const chartSpan = spanRef.current
      const cx = windowM.cx
      const cz = windowM.cz
      // Source pixels. Image row 0 is north, matching toPixel.
      const px = (x: number) => x / srcMpp + meta!.image.width / 2
      const py = (z: number) => z / srcMpp + meta!.image.height / 2
      let sw = windowM.widthM / srcMpp
      let sh = windowM.heightM / srcMpp
      let sx = px(cx) - sw / 2
      let sy = py(cz) - sh / 2
      const reqSw = sw
      const reqSh = sh
      if (sw > img.naturalWidth) sw = img.naturalWidth
      if (sh > img.naturalHeight) sh = img.naturalHeight
      if (sx < 0) sx = 0
      if (sy < 0) sy = 0
      if (sx + sw > img.naturalWidth) sx = Math.max(0, img.naturalWidth - sw)
      if (sy + sh > img.naturalHeight) sy = Math.max(0, img.naturalHeight - sh)
      // Keep the chart's shape when the frame is larger than the lake. Stretching
      // used to hide the ends that scrolling is meant to reach.
      let destX = 0
      let destY = 0
      let destW = cssW
      let destH = cssH
      if (reqSw > 0 && sw < reqSw - 0.5) {
        destW = cssW * (sw / reqSw)
        destX = (cssW - destW) / 2
      }
      if (reqSh > 0 && sh < reqSh - 0.5) {
        destH = cssH * (sh / reqSh)
        destY = (cssH - destH) / 2
      }
      if (destX > 0.5 || destY > 0.5 || destW < cssW - 0.5 || destH < cssH - 0.5) {
        ctx.fillStyle = '#16324a'
        ctx.fillRect(0, 0, cssW, cssH)
      }
      ctx.drawImage(img, sx, sy, sw, sh, destX, destY, destW, destH)

      const toScreen = (x: number, z: number) => ({
        x: destX + ((px(x) - sx) / sw) * destW,
        y: destY + ((py(z) - sy) / sh) * destH,
      })
      const chartTo = (chartX: number, chartY: number) => toScreen((chartX - meta!.image.width / 2) * srcMpp, (chartY - meta!.image.height / 2) * srcMpp)

      const kindColor: Record<HarborPiece['kind'], string> = {
        mole: '#c6b496',
        deck: '#efe6d2',
        finger: '#f7f3ea',
      }
      for (const piece of pieces) {
        const a = chartTo(piece.x0, piece.y0)
        const b = chartTo(piece.x1, piece.y1)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const len = Math.hypot(dx, dy)
        const thick = Math.max(piece.kind === 'mole' ? 2.2 : 1.7, (piece.thickness / (sw * srcMpp)) * destW)
        if (len < (piece.kind === 'mole' ? 1 : 2)) continue
        ctx.save()
        ctx.translate((a.x + b.x) / 2, (a.y + b.y) / 2)
        ctx.rotate(Math.atan2(dy, dx))
        ctx.fillStyle = piece.yachtPier === 'berth' ? '#ffcf53' : kindColor[piece.kind]
        ctx.fillRect(-len / 2 - 0.6, -thick / 2, len + 1.2, thick)
        ctx.restore()
      }

      for (const b of meta.buoys) {
        const p = toScreen(b.x, b.z)
        if (p.x < -4 || p.y < -4 || p.x > cssW + 4 || p.y > cssH + 4) continue
        ctx.beginPath()
        ctx.arc(p.x, p.y, buoyRadius(chartSpan), 0, Math.PI * 2)
        ctx.fillStyle = b.type === 'starboard' ? '#e5484d' : '#3ddc84'
        ctx.fill()
      }

      ctx.font = '600 11px Segoe UI, sans-serif'
      ctx.textAlign = 'center'
      ctx.lineWidth = 3
      if (chartSpan !== 'lake') {
        for (const piece of pieces) {
          if (piece.yachtPier !== 'berth') continue
          const point = chartTo(piece.x0, piece.y0)
          ctx.strokeStyle = '#102033'
          ctx.fillStyle = '#ffdb71'
          ctx.strokeText('Yacht pier', point.x, point.y - 6)
          ctx.fillText('Yacht pier', point.x, point.y - 6)
        }
      }
      // Near mode already names the harbor in the title. Lake and Mid keep the name
      // just above the basin so it does not cover the slips.
      if (chartSpan !== 'near') {
        HARBOR_LIMITS.forEach((basin, index) => {
          const name = meta!.harbors[index]?.name
          if (!name) return
          let top = Number.POSITIVE_INFINITY
          let mid = 0
          for (const [bx, by] of basin) {
            const p = chartTo(bx, by)
            mid += p.x
            if (p.y < top) top = p.y
          }
          const x = mid / basin.length
          const y = top - 8
          if (x < 8 || y < 16 || x > cssW - 8 || y > cssH - 8) return
          ctx.strokeStyle = 'rgba(8, 16, 28, 0.8)'
          ctx.strokeText(name, x, y)
          ctx.fillStyle = '#f4f7fb'
          ctx.fillText(name, x, y)
        })
      }

      if (telemetry.ready) {
        const p = toScreen(telemetry.x, telemetry.z)
        // The ferry can point anywhere. The sailboat cannot sail into the wind,
        // so its marker carries the red irons sector: 45° either side of it.
        if (getVessel() === 'sail') drawNoGo(ctx, p.x, p.y, windFromDegrees(getWind().blowYaw))
        const heading = Math.atan2(Math.sin(telemetry.yaw), -Math.cos(telemetry.yaw))
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(heading)
        ctx.beginPath()
        ctx.moveTo(0, -12)
        ctx.lineTo(6.5, 8)
        ctx.lineTo(0, 4)
        ctx.lineTo(-6.5, 8)
        ctx.closePath()
        ctx.fillStyle = '#f7fbff'
        ctx.strokeStyle = '#102033'
        ctx.lineWidth = 1.6
        ctx.fill()
        ctx.stroke()
        // Heading. The line grows as she makes more way, and it stays on top of the irons slice.
        const reach = 10 + Math.min(26, Math.abs(telemetry.speed) * 3.2)
        ctx.beginPath()
        ctx.moveTo(0, -8)
        ctx.lineTo(0, -reach)
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)'
        ctx.lineWidth = 1.5
        ctx.stroke()
        ctx.restore()

        drawChallenge(ctx, toScreen, cssW, cssH)
        if (cradle.phase === 'away') {
          const home = toScreen(cradle.home.x, cradle.home.z)
          ctx.save()
          ctx.strokeStyle = '#69ffe0'
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.arc(home.x, home.y, 7, 0, Math.PI * 2)
          ctx.stroke()
          ctx.strokeStyle = '#102033'
          ctx.lineWidth = 3
          ctx.strokeText('Eclipse', home.x, home.y - 12)
          ctx.fillStyle = '#69ffe0'
          ctx.fillText('Eclipse', home.x, home.y - 12)
          ctx.restore()
        }

        const hdg = formatHeading(telemetry.yaw)
        const spd = formatKnots(telemetry.speed, telemetry.sway)
        const nextRead = `${hdg}  ${spd}`
        if (readRef.current && nextRead !== lastReadText) {
          lastReadText = nextRead
          readRef.current.textContent = nextRead
        }

        let place = 'Windermere'
        let best = 850
        for (const h of meta.harbors) {
          const d = Math.hypot(h.x - telemetry.x, h.z - telemetry.z)
          if (d < best) {
            best = d
            place = h.name
          }
        }
        if (titleRef.current && place !== lastTitleText) {
          lastTitleText = place
          titleRef.current.textContent = place
        }
      }

      const others: ChartShip[] = []
      if (sharedRef.current) {
        eachFreshShip((ship) => {
          const p = toScreen(ship.x, ship.z)
          if (p.x < -24 || p.y < -24 || p.x > cssW + 24 || p.y > cssH + 24) return
          others.push({ ship, x: p.x, y: p.y })
        })
      }
      const pointer = sharedRef.current ? pointerRef.current : null
      let hot = -1
      if (pointer) {
        let best = Number.POSITIVE_INFINITY
        others.forEach((other, index) => {
          if (!overShip(pointer, other)) return
          const dist = (pointer.x - other.x) ** 2 + (pointer.y - other.y) ** 2
          if (dist < best) {
            best = dist
            hot = index
          }
        })
      }
      let shown: ChartShip | null = hot >= 0 ? others[hot] : null
      if (shown) heldRef.current = shown
      else if (heldRef.current && (stickRef.current || (pointer && overTip(pointer, tipRef.current, canvas)))) {
        const id = heldRef.current.ship.playerId
        shown = others.find((other) => other.ship.playerId === id) ?? heldRef.current
      } else heldRef.current = null
      const shownId = shown?.ship.playerId
      for (let i = 0; i < others.length; i++) {
        drawOtherBoat(ctx, others[i], others[i].ship.playerId === shownId)
      }
      placeTip(tipRef.current, tipNameRef.current, tipSpeedRef.current, tipDriveRef.current, canvas, shown)

      ctx.fillStyle = 'rgba(255,255,255,0.92)'
      ctx.font = '700 12px Segoe UI, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('N', cssW / 2, 14)

      const wind = getWind()
      const going = (windFromDegrees(wind.blowYaw) * Math.PI) / 180 + Math.PI
      const roseX = cssW - 24
      const roseY = 22
      ctx.save()
      ctx.translate(roseX, roseY)
      ctx.beginPath()
      ctx.arc(0, 0, 12, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(8, 16, 28, 0.55)'
      ctx.fill()
      ctx.rotate(going)
      ctx.beginPath()
      ctx.moveTo(0, -8)
      ctx.lineTo(3.2, -1)
      ctx.lineTo(1.3, -1)
      ctx.lineTo(1.3, 7)
      ctx.lineTo(-1.3, 7)
      ctx.lineTo(-1.3, -1)
      ctx.lineTo(-3.2, -1)
      ctx.closePath()
      ctx.fillStyle = '#9fd4ff'
      ctx.fill()
      ctx.restore()
      const windLabel = `${compassPoint(windFromDegrees(wind.blowYaw))} ${(wind.speed * MS_TO_KN).toFixed(0)} kn`
      ctx.font = '10px Segoe UI, sans-serif'
      ctx.textAlign = 'center'
      const windW = ctx.measureText(windLabel).width
      ctx.fillStyle = 'rgba(8, 16, 28, 0.55)'
      ctx.fillRect(roseX - windW / 2 - 4, roseY + 14, windW + 8, 13)
      ctx.fillStyle = '#f4f7fb'
      ctx.fillText(windLabel, roseX, roseY + 24)

      const metresPerPx = (sw * srcMpp) / Math.max(1, destW)
      const target = metresPerPx > 40 ? 5000 : metresPerPx > 12 ? 1000 : 500
      const bar = Math.min(cssW * 0.42, target / metresPerPx)
      const label = target >= 1000 ? `${target / 1000} km` : `${target} m`
      ctx.font = '10px Segoe UI, sans-serif'
      ctx.textAlign = 'left'
      const labelW = ctx.measureText(label).width
      ctx.fillStyle = 'rgba(8, 16, 28, 0.55)'
      ctx.fillRect(6, cssH - 18, bar + labelW + 14, 14)
      ctx.fillStyle = '#f4f7fb'
      ctx.fillRect(10, cssH - 12, bar, 2)
      ctx.fillText(label, 14 + bar, cssH - 8)
    }
    const pointFrom = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top }
    }
    let drag: { id: number; x: number; y: number; left: number; top: number; moved: boolean } | null = null
    const placeCanvas = () => {
      const nextLeft = `${scroll.scrollLeft}px`
      const nextTop = `${scroll.scrollTop}px`
      if (nextLeft !== lastCanvasLeft) {
        lastCanvasLeft = nextLeft
        canvas.style.left = nextLeft
      }
      if (nextTop !== lastCanvasTop) {
        lastCanvasTop = nextTop
        canvas.style.top = nextTop
      }
    }
    const onScroll = () => {
      placeCanvas()
      scheduleDraw()
      const pin = pinnedRef.current
      if (Math.abs(scroll.scrollLeft - pin.left) < 1 && Math.abs(scroll.scrollTop - pin.top) < 1) return
      followRef.current = false
    }
    const onMove = (ev: PointerEvent) => {
      if (drag && drag.id === ev.pointerId) {
        const dx = ev.clientX - drag.x
        const dy = ev.clientY - drag.y
        if (!drag.moved && Math.hypot(dx, dy) < 6) return
        drag.moved = true
        followRef.current = false
        pointerRef.current = null
        dragOnRef.current = true
        scroll.classList.add('panning')
        scroll.scrollLeft = drag.left - dx
        scroll.scrollTop = drag.top - dy
        scheduleDraw()
        return
      }
      if (ev.pointerType === 'touch') return
      pointerRef.current = pointFrom(ev)
      if (sharedRef.current) scheduleDraw()
    }
    const onLeave = (ev: PointerEvent) => {
      if (drag) return
      if (ev.pointerType === 'touch') return
      const next = ev.relatedTarget
      if (tipRef.current && next instanceof Node && tipRef.current.contains(next)) {
        stickRef.current = true
        return
      }
      stickRef.current = false
      pointerRef.current = null
      if (sharedRef.current) scheduleDraw()
    }
    const onDown = (ev: PointerEvent) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return
      drag = {
        id: ev.pointerId,
        x: ev.clientX,
        y: ev.clientY,
        left: scroll.scrollLeft,
        top: scroll.scrollTop,
        moved: false,
      }
      canvas.setPointerCapture(ev.pointerId)
    }
    const onUp = (ev: PointerEvent) => {
      if (!drag || drag.id !== ev.pointerId) return
      const moved = drag.moved
      drag = null
      dragOnRef.current = false
      scroll.classList.remove('panning')
      if (moved || ev.pointerType === 'mouse') {
        scheduleDraw()
        return
      }
      const next = pointFrom(ev)
      const prev = pointerRef.current
      if (prev && Math.hypot(prev.x - next.x, prev.y - next.y) < 8) pointerRef.current = null
      else pointerRef.current = next
      scheduleDraw()
    }
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleDraw) : null
    resizeObserver?.observe(scroll)
    scroll.addEventListener('scroll', onScroll, { passive: true })
    canvas.addEventListener('pointermove', onMove)
    canvas.addEventListener('pointerleave', onLeave)
    canvas.addEventListener('pointerdown', onDown)
    canvas.addEventListener('pointerup', onUp)
    canvas.addEventListener('pointercancel', onUp)
    const unsubscribe = subscribeRenderFrame((now) => {
      if (pendingRaf || now - lastDrawAt < 65) return
      draw(now)
    })
    scheduleDraw()
    return () => {
      dead = true
      requestDrawRef.current = () => {}
      unsubscribe()
      resizeObserver?.disconnect()
      if (pendingRaf) cancelAnimationFrame(pendingRaf)
      scroll.removeEventListener('scroll', onScroll)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointercancel', onUp)
    }
  }, [])

  const banner = shared ? mail.banner : null
  const lit = (next: ChartSpan) => chartOn && span === next
  // On a phone the scale buttons are a radio that can be turned off. The lit
  // one hides the chart; any other one brings that scale back. Tablet and
  // desktop keep the chart up.
  const chooseSpan = (next: ChartSpan) => {
    if (phone && open && span === next) {
      setOpen(false)
      return
    }
    followRef.current = true
    setSpan(next)
    setOpen(true)
  }

  return (
    <div className={['hud', 'navmap', chartOn && grown ? 'wide' : '', chartOn ? '' : 'off'].filter(Boolean).join(' ')}>
      {banner && (
        <button
          type="button"
          className="ais-banner"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => {
            flushSync(() => openAis(banner.fromId, banner.fromName))
            document.getElementById('ais-draft')?.focus({ preventScroll: true })
          }}
        >
          <span className="ais-banner-name">{banner.fromName}</span>
          <span className="ais-banner-text">{banner.text}</span>
        </button>
      )}
      <div className="navmap-head">
        <span ref={titleRef}>Chart</span>
        <span ref={readRef} className="navmap-read">—</span>
      </div>
      <div className="navmap-scroll" ref={scrollRef} role="region" aria-label="Chart">
        <div className="navmap-sheet" ref={sheetRef}>
          <canvas ref={canvasRef} />
        </div>
      </div>
      <div
        ref={tipRef}
        className="navmap-tip"
        role="tooltip"
        hidden
        onPointerEnter={() => { stickRef.current = true }}
        onPointerLeave={(ev) => {
          const next = ev.relatedTarget
          if (canvasRef.current && next instanceof Node && canvasRef.current.contains(next)) {
            stickRef.current = false
            return
          }
          stickRef.current = false
          pointerRef.current = null
          heldRef.current = null
          requestDrawRef.current()
        }}
      >
        <strong ref={tipNameRef} />
        <span ref={tipSpeedRef} />
        <span ref={tipDriveRef} />
        <button
          type="button"
          onClick={() => {
            const ship = heldRef.current?.ship
            if (!ship) return
            // Mount the field inside this tap. iOS only opens the keyboard for
            // a focus call that happens in the gesture, not in an effect later.
            flushSync(() => openAis(ship.playerId, ship.name || 'Sailor'))
            document.getElementById('ais-draft')?.focus({ preventScroll: true })
            stickRef.current = false
            pointerRef.current = null
            heldRef.current = null
          }}
        >
          Message
        </button>
      </div>
      <div className="navmap-zoom" role="group" aria-label="Chart scale">
        <button type="button" className={lit('lake') ? 'active' : ''} aria-pressed={lit('lake')} onClick={() => chooseSpan('lake')}>
          Lake
        </button>
        <button type="button" className={lit('mid') ? 'active' : ''} aria-pressed={lit('mid')} onClick={() => chooseSpan('mid')}>
          Mid
        </button>
        <button type="button" className={lit('near') ? 'active' : ''} aria-pressed={lit('near')} onClick={() => chooseSpan('near')}>
          Near
        </button>
        {!phone && (
          <button
            type="button"
            className={chartOn && wide ? 'active' : ''}
            aria-pressed={chartOn && wide}
            onClick={() => setWide((on) => !on)}
          >
            {chartOn && wide ? 'Shrink' : 'Expand'}
          </button>
        )}
      </div>
    </div>
  )
}

function overTip(pointer: { x: number; y: number }, tip: HTMLElement | null, canvas: HTMLCanvasElement) {
  if (!tip || tip.hidden) return false
  const box = tip.getBoundingClientRect()
  const host = canvas.getBoundingClientRect()
  const x = host.left + pointer.x
  const y = host.top + pointer.y
  const pad = 16
  return x >= box.left - pad && x <= box.right + pad && y >= box.top - pad && y <= box.bottom + pad
}

function overShip(pointer: { x: number; y: number }, other: ChartShip) {
  const dx = pointer.x - other.x
  const dy = pointer.y - other.y
  if (dx * dx + dy * dy <= SHIP_HIT * SHIP_HIT) return true
  const half = Math.min(72, 8 + other.ship.name.length * 3.2)
  return Math.abs(dx) <= half && dy < -2 && dy > -30
}

/** Screen radius of the red irons slice. It sits just past the boat glyph. */
const NO_GO_RADIUS = 30
/** How far each boundary keeps going past the slice. */
const NO_GO_RAY = 68

/** Circle on the sailboat marker: red irons slice, green everywhere else, edges continued outward. */
function drawNoGo(ctx: CanvasRenderingContext2D, x: number, y: number, windFromDeg: number) {
  const { start, end } = noGoSector(windFromDeg)
  const open = sailingSector(windFromDeg)
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.arc(0, 0, NO_GO_RADIUS, open.start, open.end)
  ctx.closePath()
  ctx.fillStyle = 'rgba(48, 196, 104, 0.21)'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(0, 0, NO_GO_RADIUS, open.start, open.end)
  ctx.strokeStyle = 'rgba(156, 230, 180, 0.35)'
  ctx.lineWidth = 1.25
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.arc(0, 0, NO_GO_RADIUS, start, end)
  ctx.closePath()
  ctx.fillStyle = 'rgba(255, 46, 54, 0.25)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 130, 128, 0.38)'
  ctx.lineWidth = 1.25
  ctx.stroke()
  ctx.beginPath()
  ctx.lineCap = 'round'
  ctx.strokeStyle = 'rgba(255, 112, 108, 0.95)'
  ctx.lineWidth = 1.5
  for (const angle of [start, end]) {
    const inner = noGoBoundaryPoint(angle, NO_GO_RADIUS)
    const outer = noGoBoundaryPoint(angle, NO_GO_RAY)
    ctx.moveTo(inner.x, inner.y)
    ctx.lineTo(outer.x, outer.y)
  }
  ctx.stroke()
  ctx.restore()
}

/** Gold ring on the target dock, and an edge arrow when that dock is off the chart. */
function drawChallenge(
  ctx: CanvasRenderingContext2D,
  toScreen: (x: number, z: number) => { x: number; y: number },
  cssW: number,
  cssH: number,
) {
  const challenge = getChallenge()
  const berth = challenge.target
  const site = challenge.yacht?.site
  const spot = challenge.pilot?.ship ?? site ?? (berth && (challenge.yacht ? berth : packageWorld(berth)))
  if (!spot) return
  ctx.save()
  ctx.strokeStyle = '#f5c242'
  ctx.lineWidth = 3
  ctx.lineCap = 'round'
  if (berth) {
    const ends = berthEnds(berth)
    const a = toScreen(ends.x0, ends.z0)
    const b = toScreen(ends.x1, ends.z1)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }

  const p = toScreen(spot.x, spot.z)
  if (challenge.pilot) {
    const end = toScreen(challenge.pilot.destination.x, challenge.pilot.destination.z)
    ctx.save()
    ctx.lineWidth = 1.5
    ctx.setLineDash([5, 4])
    ctx.beginPath()
    ctx.moveTo(p.x, p.y)
    ctx.lineTo(end.x, end.y)
    ctx.stroke()
    ctx.restore()
  }
  if (site) {
    const radius = challenge.phase === 'dive' ? LANDING_RADIUS : LAUNCH_RADIUS
    const pixels = toScreen(site.x + radius, site.z).x - p.x
    if (pixels > 8) {
      ctx.beginPath()
      ctx.arc(p.x, p.y, pixels, 0, Math.PI * 2)
      ctx.lineWidth = 1.5
      ctx.stroke()
    }
  }
  const margin = 14
  const inside = p.x >= margin && p.y >= margin && p.x <= cssW - margin && p.y <= cssH - margin
  if (inside) {
    ctx.beginPath()
    ctx.arc(p.x, p.y, 7, 0, Math.PI * 2)
    ctx.lineWidth = 2
    ctx.stroke()
    if (challenge.cargo === 'dock') {
      ctx.beginPath()
      ctx.arc(p.x, p.y, 3.4, 0, Math.PI * 2)
      ctx.fillStyle = '#e25b2a'
      ctx.fill()
    }
  } else {
    const cx = cssW / 2
    const cy = cssH / 2
    const vx = p.x - cx
    const vy = p.y - cy
    const sx = (cssW / 2 - margin) / Math.max(Math.abs(vx), 0.001)
    const sy = (cssH / 2 - margin) / Math.max(Math.abs(vy), 0.001)
    const t = Math.min(sx, sy)
    ctx.translate(cx + vx * t, cy + vy * t)
    ctx.rotate(Math.atan2(vy, vx))
    ctx.beginPath()
    ctx.moveTo(8, 0)
    ctx.lineTo(-6, 5)
    ctx.lineTo(-6, -5)
    ctx.closePath()
    ctx.fillStyle = '#f5c242'
    ctx.fill()
  }
  ctx.restore()
}

function drawOtherBoat(ctx: CanvasRenderingContext2D, other: ChartShip, hot: boolean) {
  const { ship, x, y } = other
  const heading = Math.atan2(Math.sin(ship.yaw), -Math.cos(ship.yaw))
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(heading)
  ctx.beginPath()
  ctx.moveTo(0, -10)
  ctx.lineTo(5.5, 7)
  ctx.lineTo(0, 3)
  ctx.lineTo(-5.5, 7)
  ctx.closePath()
  ctx.fillStyle = hot ? '#ffe7ad' : '#f6c453'
  ctx.strokeStyle = '#2a1c08'
  ctx.lineWidth = hot ? 2.2 : 1.4
  ctx.fill()
  ctx.stroke()
  const surge = Number.isFinite(ship.speed) ? ship.speed : 0
  const reach = 8 + Math.min(20, Math.abs(surge) * 3.2)
  ctx.beginPath()
  ctx.moveTo(0, -6)
  ctx.lineTo(0, -reach)
  ctx.strokeStyle = 'rgba(246, 196, 83, 0.95)'
  ctx.lineWidth = 1.4
  ctx.stroke()
  ctx.restore()

  const name = ship.name || 'Sailor'
  ctx.font = '600 10px Segoe UI, sans-serif'
  ctx.textAlign = 'center'
  ctx.lineWidth = 3
  ctx.strokeStyle = 'rgba(8, 16, 28, 0.82)'
  ctx.strokeText(name, x, y - 14)
  ctx.fillStyle = hot ? '#fff6df' : '#ffe3a3'
  ctx.fillText(name, x, y - 14)
}

function placeTip(
  tip: HTMLDivElement | null,
  nameNode: HTMLElement | null,
  speedNode: HTMLElement | null,
  driveNode: HTMLElement | null,
  canvas: HTMLCanvasElement,
  other: ChartShip | null,
) {
  if (!tip || !nameNode || !speedNode || !driveNode) return
  if (!other) {
    tip.hidden = true
    return
  }
  const { ship } = other
  nameNode.textContent = ship.name || 'Sailor'
  speedNode.textContent = formatKnots(ship.speed, ship.sway)
  if (ship.kind === 'triton') {
    driveNode.textContent = ship.carrier ? 'Aboard Eclipse' : 'Depth ' + (ship.depth ?? 0).toFixed(1) + ' m'
  } else if (ship.kind === 'eclipse' && ship.tender) {
    driveNode.textContent = 'Anchored'
  } else if (ship.kind === 'eclipse' && Math.abs(ship.bowThrust ?? 0) + Math.abs(ship.sternThrust ?? 0) > 0.02) {
    driveNode.textContent = 'Maneuvering'
  } else {
    driveNode.textContent = propulsionLabel(ship.port, ship.starboard, ship.hoist, ship.jibHoist, ship.spinHoist)
  }
  tip.hidden = false
  const frame = canvas.closest('.navmap')
  if (!(frame instanceof HTMLElement)) return
  const host = canvas.getBoundingClientRect()
  const parent = frame.getBoundingClientRect()
  const parentW = frame.clientWidth
  const left = host.left - parent.left - frame.clientLeft + other.x
  const top = host.top - parent.top - frame.clientTop + other.y
  tip.style.left = `${left}px`
  tip.style.top = `${top}px`
  const tipW = tip.offsetWidth
  const min = tipW / 2 + 4
  const max = Math.max(min, parentW - tipW / 2 - 4)
  tip.style.left = `${Math.min(max, Math.max(min, left))}px`
  const above = top - tip.offsetHeight - 12
  if (above < 4) tip.dataset.place = 'below'
  else delete tip.dataset.place
}
