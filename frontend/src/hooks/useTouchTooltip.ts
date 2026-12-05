import { useEffect, useRef, useState, type PointerEvent, type TouchEvent } from 'react'

/** Finger travel before a touch counts as a drag rather than a tap. */
const SLOP_PX = 10

/**
 * Recharts moves its tooltip on every touchmove, so scrolling the page across a chart opens it,
 * and nothing closes it again. Under touch input this takes over the tooltip's visibility: a tap
 * or a sideways drag on the chart opens it, a vertical swipe or a touch outside the chart closes
 * it. Recharts still decides which point the tooltip shows. A mouse hands control back to Recharts.
 *
 * Spread `containerProps` on the ChartContainer and pass `active` to its ChartTooltip.
 */
export function useTouchTooltip() {
  const ref = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const tapped = useRef(false)
  // undefined: Recharts decides, as it does for the mouse.
  const [active, setActive] = useState<boolean>()

  useEffect(() => {
    if (!active) return
    const closeOutside = (e: globalThis.TouchEvent) => {
      if (!ref.current?.contains(e.target as Node)) setActive(false)
    }
    document.addEventListener('touchstart', closeOutside, { capture: true, passive: true })
    return () => document.removeEventListener('touchstart', closeOutside, { capture: true })
  }, [active])

  const containerProps = {
    ref,
    onTouchStart: (e: TouchEvent) => {
      const touch = e.touches[0]
      start.current = e.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null
      tapped.current = false
    },
    onTouchMove: (e: TouchEvent) => {
      const touch = e.touches[0]
      if (!start.current || !touch) return
      const dx = Math.abs(touch.clientX - start.current.x)
      const dy = Math.abs(touch.clientY - start.current.y)
      if (Math.max(dx, dy) < SLOP_PX) return
      start.current = null
      setActive(dx > dy)
    },
    onTouchEnd: () => {
      tapped.current = start.current != null
      start.current = null
    },
    onTouchCancel: () => {
      start.current = null
    },
    // Open on the click that follows a tap, by when Recharts has moved to the tapped point.
    onClick: () => {
      if (tapped.current) setActive(true)
      tapped.current = false
    },
    onPointerMove: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') setActive(undefined)
    },
  }

  return { active, containerProps }
}
