import { useRef } from 'react'
import { tr } from '@/lib/tr'

/** Полоска вверху нижней шторки на телефоне: смахнуть вниз или нажать — закрыть. */
export function SheetHandle({ onClose }: { onClose: () => void }) {
  const from = useRef<number | null>(null)
  return (
    <button
      type="button"
      aria-label={tr('Закрыть')}
      onClick={onClose}
      onTouchStart={(e) => {
        from.current = e.touches[0]?.clientY ?? null
      }}
      onTouchEnd={(e) => {
        const y = e.changedTouches[0]?.clientY
        if (from.current !== null && y !== undefined && y - from.current > 40) onClose()
        from.current = null
      }}
      className="flex h-7 w-full shrink-0 touch-none items-center justify-center rounded-t-2xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span aria-hidden className="h-1 w-10 rounded-full bg-muted-foreground/30" />
    </button>
  )
}
