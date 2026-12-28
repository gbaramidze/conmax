import { ChevronDown, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { FacetPicker, type FacetOption } from '@/features/tasks/facet-picker'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

/** Один фильтр списка: подпись, варианты, что выбрано и как выбор записать в адрес страницы. Общее для задач и форм. */
export interface Facet<S, K extends string = string> {
  key: K
  label: string
  multiple: boolean
  options: FacetOption[]
  selected: string[]
  set: (values: string[]) => Partial<S>
  /** Своё содержимое под списком (например, даты «с» и «по») */
  footer?: ReactNode
  /** Подпись выбранного, если её нет среди вариантов */
  valueLabel?: (value: string) => string
}

const labelOf = <S,>(f: Facet<S>, v: string) => f.options.find((o) => o.value === v)?.label ?? f.valueLabel?.(v) ?? v

/** Подпись выбранного: одно значение — его название, несколько — число. */
function summary<S>(f: Facet<S>): string | null {
  if (!f.selected.length) return null
  return f.selected.length > 1 ? String(f.selected.length) : labelOf(f, f.selected[0]!)
}

export function FacetButton<S>({ facet, onChange, wide }: { facet: Facet<S>; onChange: (patch: Partial<S>) => void; wide?: boolean }) {
  const value = summary(facet)
  return (
    <FacetPicker
      title={facet.label}
      options={facet.options}
      selected={facet.selected}
      multiple={facet.multiple}
      footer={facet.footer}
      onChange={(v) => onChange(facet.set(v))}
      trigger={
        <Button
          variant="outline"
          size="sm"
          className={cn(
            'max-w-64 justify-start',
            !value && 'border-dashed text-muted-foreground',
            value && 'border-primary/40 bg-primary/5',
            wide && 'h-11 w-full max-w-none justify-between md:h-11',
          )}
        >
          {wide ? (
            <>
              <span className="text-foreground">{facet.label}</span>
              <span className={cn('ml-auto truncate', value ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{value ?? tr('Все')}</span>
            </>
          ) : (
            <span className="truncate">
              {facet.label}
              {value && (
                <>
                  : <span className="font-semibold text-foreground">{value}</span>
                </>
              )}
            </span>
          )}
          <ChevronDown className="opacity-60" />
        </Button>
      }
    />
  )
}

/** Строка активных фильтров: «Статус: В работе ×» и «Сбросить всё». */
export function FacetChips<S>({ facets, query, clearQuery, onChange, onClear }: { facets: Facet<S>[]; query: string | undefined; clearQuery: Partial<S>; onChange: (patch: Partial<S>) => void; onClear: () => void }) {
  const chips: { id: string; text: string; clear: Partial<S> }[] = []
  if (query) chips.push({ id: 'q', text: tr('Поиск: «{{q}}»', { q: query }), clear: clearQuery })
  for (const f of facets) for (const v of f.selected) chips.push({ id: `${f.key}:${v}`, text: `${f.label}: ${labelOf(f, v)}`, clear: f.set(f.selected.filter((x) => x !== v)) })
  if (chips.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label={tr('Активные фильтры')}>
      {chips.map((c) => (
        <span key={c.id} className="inline-flex max-w-72 items-center gap-1 rounded-full border bg-card py-0.5 pl-2.5 pr-1 text-xs">
          <span className="truncate">{c.text}</span>
          <button
            type="button"
            className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={tr('Убрать фильтр «{{name}}»', { name: c.text })}
            onClick={() => onChange(c.clear)}
          >
            <X className="size-3.5" />
          </button>
        </span>
      ))}
      {chips.length > 1 && (
        <Button variant="ghost" size="xs" onClick={onClear}>
          {tr('Сбросить всё')}
        </Button>
      )}
    </div>
  )
}
