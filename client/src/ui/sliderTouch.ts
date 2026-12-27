import { useEffect, type RefObject } from 'react'

/**
 * iPad Safari leaves fullscreen when a touch drag counts as a scroll.
 * `touch-action: none` is not enough there, and React's touch listeners are
 * passive, so `preventDefault` in an `onTouchMove` handler does not count.
 * These listeners sit on the slider itself and are not passive, so the drag
 * never becomes a scroll.
 */
export function useCancelSliderTouch(ref: RefObject<HTMLElement | SVGGElement | null>) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const block = (e: Event) => {
      if (e.cancelable) e.preventDefault()
    }
    el.addEventListener('touchstart', block, { capture: true, passive: false })
    el.addEventListener('touchmove', block, { capture: true, passive: false })
    return () => {
      el.removeEventListener('touchstart', block, { capture: true })
      el.removeEventListener('touchmove', block, { capture: true })
    }
  }, [ref])
}

/** A rail's knob center travels between two inset stops. Use the same
 * geometry to draw a setting and to read it back from a pointer. */
const KNOB_RADIUS = 14
export function sliderFraction(el: HTMLElement, axis: 'x' | 'y', coordinate: number, inset = KNOB_RADIUS) {
  const rect = el.getBoundingClientRect()
  const start = axis === 'x' ? rect.left : rect.top
  const size = axis === 'x' ? rect.width : rect.height
  return Math.min(1, Math.max(0, (coordinate - start - inset) / Math.max(1, size - 2 * inset)))
}

export function sliderPosition(fraction: number) {
  return `calc(${KNOB_RADIUS}px + ${fraction} * (100% - ${2 * KNOB_RADIUS}px))`
}
