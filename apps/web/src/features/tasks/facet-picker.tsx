import { tr } from '@/lib/tr'
import { Check, Search } from 'lucide-react'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { ResponsivePicker, useFullscreenPicker } from '@/components/responsive-picker'
import { cn } from '@/lib/utils'

export interface FacetOption {
  value: string
  label: string
  /** Код или значок перед названием */
  prefix?: ReactNode
  /** Отступ уровня в дереве (локации, направления) */
  depth?: number
  /** Дополнительные слова для поиска (код, путь) */
  keywords?: string
  /** Пункт-исключение вроде «Без исполнителя»: отделяется чертой */
  special?: boolean
}

/** Больше стольких строк не рисуем — просим уточнить поиск (у RTG1 больше 500 помещений). */
const RENDER_LIMIT = 150

/**
 * Выпадающий выбор с поиском: один пункт (single) или несколько (галочки).
 * Общий для фильтров списка и полей карточки задачи.
 */
export function FacetPicker({
  trigger,
  options,
  selected,
  onChange,
  multiple = false,
  title,
  searchPlaceholder = tr('Найти…'),
  align = 'start',
  disabled,
  footer,
}: {
  trigger: ReactNode
  options: FacetOption[]
  selected: string[]
  onChange: (next: string[]) => void
  multiple?: boolean
  title?: string
  searchPlaceholder?: string
  align?: 'start' | 'end' | 'center'
  disabled?: boolean
  footer?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const full = useFullscreenPicker()
  const [query, setQuery] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  const searchable = options.length > 7
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => `${o.label} ${o.keywords ?? ''}`.toLowerCase().includes(q))
  }, [options, query])
  const shown = filtered.slice(0, RENDER_LIMIT)
  const chosen = new Set(selected)

  function toggle(value: string) {
    if (!multiple) {
      onChange(chosen.has(value) ? [] : [value])
      setOpen(false)
      return
    }
    const next = new Set(chosen)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    onChange([...next])
  }

  /** Стрелки вверх/вниз ходят по пунктам, из поля поиска — на первый пункт. */
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const items = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-option]') ?? [])]
    if (!items.length) return
    e.preventDefault()
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'ArrowDown' ? (i < 0 ? 0 : Math.min(i + 1, items.length - 1)) : i <= 0 ? -1 : i - 1
    if (next < 0) (listRef.current?.parentElement?.querySelector('input') as HTMLInputElement | null)?.focus()
    else items[next]!.focus()
  }

  return (
    <ResponsivePicker
      open={open}
      onOpenChange={(v) => {
        setOpen(v && !disabled)
        if (!v) setQuery('')
      }}
      title={title ?? searchPlaceholder}
      align={align}
      contentClassName="flex w-72 flex-col gap-1 p-1.5"
      onKeyDown={onKeyDown}
      trigger={trigger}
    >
        {title && !full && <p className="px-2 pt-1 text-xs font-medium text-muted-foreground">{title}</p>}
        {searchable && (
          <label className="flex shrink-0 items-center gap-2 rounded-md border px-2 focus-within:border-ring">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <input
              autoFocus={!full}
              className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:h-9 md:text-sm"
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                // Enter в поиске выбирает первый найденный пункт
                if (e.key === 'Enter' && shown[0]) {
                  e.preventDefault()
                  toggle(shown[0].value)
                }
              }}
            />
          </label>
        )}
        <div ref={listRef} role="listbox" aria-multiselectable={multiple} className={cn('overflow-y-auto overscroll-contain', full ? 'min-h-0 flex-1' : 'max-h-72')}>
          {shown.map((o, i) => {
            const isOn = chosen.has(o.value)
            const divider = i > 0 && shown[i - 1]!.special && !o.special
            return (
              <button
                key={o.value}
                type="button"
                data-option
                role="option"
                aria-selected={isOn}
                onClick={() => toggle(o.value)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent max-md:min-h-11',
                  divider && 'mt-1 border-t pt-2',
                  o.special && 'text-muted-foreground',
                )}
              >
                <span
                  className={cn(
                    'flex size-4 shrink-0 items-center justify-center',
                    multiple && 'rounded border',
                    multiple && isOn && 'border-primary bg-primary text-primary-foreground',
                  )}
                  aria-hidden
                >
                  {isOn && <Check className="size-3.5" />}
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-1.5" style={o.depth ? { paddingLeft: o.depth * 12 } : undefined}>
                  {o.prefix}
                  <span className="truncate">{o.label}</span>
                </span>
              </button>
            )
          })}
          {filtered.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">{tr('Ничего не найдено')}</p>}
          {filtered.length > RENDER_LIMIT && (
            <p className="px-2 py-2 text-xs text-muted-foreground">{tr('Показаны первые {{n}}. Уточните поиск.', { n: RENDER_LIMIT })}</p>
          )}
        </div>
        {multiple && selected.length > 0 && (
          <button type="button" className="rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-accent" onClick={() => onChange([])}>
            {tr('Снять выбор')}
          </button>
        )}
        {footer}
    </ResponsivePicker>
  )
}
