import { X } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEventHandler, type ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

const PHONE_QUERY = '(max-width: 767px)'

/** На телефоне выбор из списка открывается на весь экран: у поля ему мешает клавиатура. */
export function useFullscreenPicker(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(PHONE_QUERY)
      m.addEventListener('change', cb)
      return () => m.removeEventListener('change', cb)
    },
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false,
  )
}

function readViewport() {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null
  return vv ? { top: vv.offsetTop, height: vv.height } : { top: 0, height: typeof window !== 'undefined' ? window.innerHeight : 0 }
}

/** Видимая часть экрана над клавиатурой: окно во весь экран занимает ровно её, и нижние строки не уходят под клавиатуру. */
function useVisibleViewport() {
  const [box, setBox] = useState(readViewport)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => setBox(readViewport())
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])
  return box
}

/**
 * Оболочка для выбора из списка: на компьютере — всплывающее окно у поля, на телефоне — экран целиком
 * с заголовком и крестиком. Содержимое одно и то же; чтобы список растянулся на всю высоту, компонент
 * сам проверяет `useFullscreenPicker()` и вместо max-h ставит `min-h-0 flex-1`.
 */
export function ResponsivePicker({
  open,
  onOpenChange,
  trigger,
  title,
  children,
  align = 'start',
  contentClassName,
  onKeyDown,
  focusOnOpen = true,
  headerStart,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger: ReactNode
  /** Заголовок экрана на телефоне (на компьютере не показывается) */
  title: string
  children: ReactNode
  align?: 'start' | 'end' | 'center'
  /** Классы всплывающего окна на компьютере */
  contentClassName?: string
  onKeyDown?: KeyboardEventHandler
  /** false — на компьютере фокус не переносится в окно автоматически */
  focusOnOpen?: boolean
  /** Кнопка слева от заголовка на телефоне (например, «Назад») */
  headerStart?: ReactNode
}) {
  const full = useFullscreenPicker()

  if (!full) {
    return (
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent align={align} className={contentClassName} onKeyDown={onKeyDown} onOpenAutoFocus={focusOnOpen ? undefined : (e) => e.preventDefault()}>
          {children}
        </PopoverContent>
      </Popover>
    )
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <FullscreenBody title={title} onKeyDown={onKeyDown} headerStart={headerStart}>
          {children}
        </FullscreenBody>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function FullscreenBody({ title, onKeyDown, headerStart, children }: { title: string; onKeyDown?: KeyboardEventHandler; headerStart?: ReactNode; children: ReactNode }) {
  const { top, height } = useVisibleViewport()
  const ref = useRef<HTMLDivElement>(null)
  return (
    <DialogPrimitive.Content
      ref={ref}
      aria-describedby={undefined}
      // клавиатура не выскакивает сама: фокус на самом окне (а не на поле под ним) — сначала виден весь список, поиск по нажатию
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        ref.current?.focus({ preventScroll: true })
      }}
      onKeyDown={onKeyDown}
      style={{ top, height }}
      className="fixed inset-x-0 z-[70] flex flex-col bg-background text-sm text-foreground outline-none data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-bottom-4"
    >
      <div className="flex shrink-0 items-center gap-1 border-b px-1 pt-[env(safe-area-inset-top)]">
        {headerStart}
        <DialogPrimitive.Title className={cn('min-w-0 flex-1 truncate py-3 text-base font-semibold', !headerStart && 'pl-3')}>{title}</DialogPrimitive.Title>
        <DialogPrimitive.Close asChild>
          <button type="button" aria-label={tr('Закрыть')} className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="size-5" aria-hidden />
          </button>
        </DialogPrimitive.Close>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">{children}</div>
    </DialogPrimitive.Content>
  )
}
