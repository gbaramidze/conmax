import { useEffect, useLayoutEffect, useRef, useState } from 'react'

// Выделение рамкой, как в проводнике Windows: нажать мышью на пустом месте и тянуть.
// Рамка рисуется в координатах содержимого прокручиваемой области, поэтому при прокрутке она «держится» за файлы.

export interface MarqueeRect {
  left: number
  top: number
  width: number
  height: number
}

interface Box {
  key: string
  l: number
  t: number
  r: number
  b: number
}

/** Элементы, которые можно выделить, помечены data-key; на них, на кнопках и полях рамку не начинаем. */
const NO_START = '[data-key], button, a, input, textarea, select, [role="menu"], [data-no-marquee]'
const EDGE = 28

export function useMarquee({ containerRef, picked, onSelect, enabled }: {
  containerRef: React.RefObject<HTMLElement | null>
  /** выделение на момент нажатия: с Ctrl рамка добавляет и снимает относительно него */
  picked: Set<string>
  onSelect: (keys: Set<string>, done: boolean) => void
  enabled: boolean
}) {
  const [rect, setRect] = useState<MarqueeRect | null>(null)
  const latest = useRef({ picked, onSelect })
  useLayoutEffect(() => {
    latest.current = { picked, onSelect }
  })
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  const onPointerDown = (e: React.PointerEvent) => {
    const el = containerRef.current
    if (!enabled || !el || e.pointerType !== 'mouse' || e.button !== 0) return
    if (!(e.target instanceof Element) || e.target.closest(NO_START)) return
    // полоса прокрутки: нажатие правее/ниже содержимого — это прокрутка, а не рамка
    const r0 = el.getBoundingClientRect()
    if (e.clientX - r0.left > el.clientWidth || e.clientY - r0.top > el.clientHeight) return
    e.preventDefault()
    el.focus({ preventScroll: true })

    const additive = e.ctrlKey || e.metaKey || e.shiftKey
    const base = additive ? new Set(latest.current.picked) : new Set<string>()
    const toContent = (cx: number, cy: number) => {
      const r = el.getBoundingClientRect()
      return { x: cx - r.left + el.scrollLeft, y: cy - r.top + el.scrollTop }
    }
    const start = toContent(e.clientX, e.clientY)
    const measure = (): Box[] => {
      const r = el.getBoundingClientRect()
      return [...el.querySelectorAll<HTMLElement>('[data-key]')].map((n) => {
        const b = n.getBoundingClientRect()
        const l = b.left - r.left + el.scrollLeft
        const t = b.top - r.top + el.scrollTop
        return { key: n.dataset.key!, l, t, r: l + b.width, b: t + b.height }
      })
    }
    const boxes = measure()
    let pointer = { x: e.clientX, y: e.clientY }
    let active = false
    let frame = 0
    let lastKey = ''

    const update = () => {
      const cur = toContent(pointer.x, pointer.y)
      const left = Math.max(0, Math.min(start.x, cur.x))
      const top = Math.max(0, Math.min(start.y, cur.y))
      const right = Math.min(el.scrollWidth, Math.max(start.x, cur.x))
      const bottom = Math.min(el.scrollHeight, Math.max(start.y, cur.y))
      setRect({ left, top, width: right - left, height: bottom - top })
      const next = new Set(base)
      for (const b of boxes) {
        if (b.r < left || b.l > right || b.b < top || b.t > bottom) continue
        if (additive && base.has(b.key)) next.delete(b.key)
        else next.add(b.key)
      }
      const k = [...next].sort().join('|')
      if (k !== lastKey) {
        lastKey = k
        latest.current.onSelect(next, false)
      }
    }
    // у края области — прокручиваем, пока мышь там
    const tick = () => {
      const r = el.getBoundingClientRect()
      let dy = 0
      if (pointer.y < r.top + EDGE) dy = -Math.ceil((r.top + EDGE - pointer.y) / 2)
      else if (pointer.y > r.bottom - EDGE) dy = Math.ceil((pointer.y - (r.bottom - EDGE)) / 2)
      if (dy && el.scrollHeight > el.clientHeight) {
        el.scrollTop += Math.max(-40, Math.min(40, dy))
        update()
      }
      frame = requestAnimationFrame(tick)
    }
    const move = (ev: PointerEvent) => {
      pointer = { x: ev.clientX, y: ev.clientY }
      if (!active) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return
        active = true
        frame = requestAnimationFrame(tick)
      }
      update()
    }
    const up = () => {
      cleanup()
      if (!active) {
        // простой щелчок по пустому месту снимает выделение
        if (!additive) latest.current.onSelect(new Set(), true)
        return
      }
      latest.current.onSelect(new Set(lastKey ? lastKey.split('|') : []), true)
    }
    const cleanup = () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      setRect(null)
      stop.current = null
    }
    stop.current?.()
    stop.current = cleanup
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  return { rect, onPointerDown }
}

/** Соседний элемент по стрелке — по расположению на экране, поэтому работает в любом виде (значки, список, таблица). */
export function neighborKey(container: HTMLElement, fromKey: string | null, dir: 'up' | 'down' | 'left' | 'right'): string | null {
  const nodes = [...container.querySelectorAll<HTMLElement>('[data-key]')]
  if (nodes.length === 0) return null
  const from = fromKey ? nodes.find((n) => n.dataset.key === fromKey) : undefined
  if (!from) return nodes[0].dataset.key ?? null
  const a = from.getBoundingClientRect()
  const ax = a.left + a.width / 2
  const ay = a.top + a.height / 2
  let best: { key: string; score: number } | null = null
  for (const n of nodes) {
    if (n === from) continue
    const b = n.getBoundingClientRect()
    const bx = b.left + b.width / 2
    const by = b.top + b.height / 2
    const dx = bx - ax
    const dy = by - ay
    let main: number
    let cross: number
    if (dir === 'down') [main, cross] = [dy, dx]
    else if (dir === 'up') [main, cross] = [-dy, dx]
    else if (dir === 'right') [main, cross] = [dx, dy]
    else [main, cross] = [-dx, dy]
    if (main < 2) continue
    // сначала ближайший ряд (колонка), в нём — ближайший по другой оси
    const aligned = Math.abs(cross) < (dir === 'up' || dir === 'down' ? a.width / 2 + 1 : a.height / 2 + 1)
    const score = (aligned ? 0 : 1e6) + main * 1000 + Math.abs(cross)
    if (!best || score < best.score) best = { key: n.dataset.key!, score }
  }
  if (best) return best.key
  // в строке значков стрелка вправо на последнем — переход на следующий ряд, как в проводнике
  const i = nodes.indexOf(from)
  if (dir === 'right' && i < nodes.length - 1) return nodes[i + 1].dataset.key ?? null
  if (dir === 'left' && i > 0) return nodes[i - 1].dataset.key ?? null
  return null
}
