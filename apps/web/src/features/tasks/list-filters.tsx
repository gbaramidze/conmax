import { tr } from '@/lib/tr'
import { ChevronDown, Search, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import type { DisciplineNode } from '@/features/disciplines/api'
import type { LocationNode } from '@/features/locations/api'
import {
  DUE_FILTER_LABELS,
  DUE_FILTERS,
  PRIORITY_LABELS,
  TASK_TYPE_LABELS,
  type DueFilter,
  type Priority,
  type StatusCategory,
} from '@/features/tasks/api'
import { FacetPicker, type FacetOption } from '@/features/tasks/facet-picker'
import { CLEARED_FILTERS, joinList, splitList, type TaskSearch } from '@/features/tasks/list-search'
import { PriorityIcon, STATUS_DOT } from '@/features/tasks/status-badge'
import { cn } from '@/lib/utils'

export interface FilterSources {
  statuses: { id: string; name: string; category: string }[]
  people: { id: string; name: string }[]
  disciplines: DisciplineNode[]
  locations: LocationNode[]
  tags: { tag: string; n: number }[]
  uid: string
}

type FacetKey = 'status' | 'assignee' | 'due' | 'priority' | 'type' | 'discipline' | 'location' | 'reporter' | 'tag'

interface Facet {
  key: FacetKey
  label: string
  multiple: boolean
  options: FacetOption[]
  selected: string[]
  set: (values: string[]) => Partial<TaskSearch>
}

/** Описание всех фильтров списка: подписи, варианты, как читать и писать их в URL. */
function useFacets(search: TaskSearch, src: FilterSources): Facet[] {
  return useMemo(() => {
    const me = src.people.find((p) => p.id === src.uid)
    const people = (special: FacetOption[]): FacetOption[] => [
      ...special,
      ...(me ? [{ value: me.id, label: tr('Я ({{name}})', { name: me.name }), special: true }] : []),
      ...src.people.filter((p) => p.id !== src.uid).map((p) => ({ value: p.id, label: p.name })),
    ]
    return [
      {
        key: 'status',
        label: tr('Статус'),
        multiple: true,
        options: src.statuses.map((s) => ({
          value: s.id,
          label: s.name,
          prefix: <span className={`size-2 shrink-0 rounded-full ${STATUS_DOT[s.category as StatusCategory]}`} aria-hidden />,
        })),
        selected: splitList(search.status),
        set: (v) => ({ status: joinList(v) }),
      },
      {
        key: 'assignee',
        label: tr('Исполнитель'),
        multiple: true,
        options: people([{ value: 'none', label: tr('Без исполнителя'), special: true }]),
        selected: splitList(search.assignee),
        set: (v) => ({ assignee: joinList(v) }),
      },
      {
        key: 'due',
        label: tr('Срок'),
        multiple: false,
        options: DUE_FILTERS.map((d) => ({ value: d, label: DUE_FILTER_LABELS[d] })),
        selected: search.due ? [search.due] : [],
        set: (v) => ({ due: (v[0] as DueFilter | undefined) ?? undefined }),
      },
      {
        key: 'priority',
        label: tr('Приоритет'),
        multiple: true,
        options: (['critical', 'high', 'normal', 'low'] as Priority[]).map((p) => ({
          value: p,
          label: PRIORITY_LABELS[p],
          prefix: <PriorityIcon priority={p} />,
        })),
        selected: splitList(search.priority),
        set: (v) => ({ priority: joinList(v) }),
      },
      {
        key: 'type',
        label: tr('Тип'),
        multiple: true,
        options: Object.entries(TASK_TYPE_LABELS).map(([value, label]) => ({ value, label })),
        selected: splitList(search.type),
        set: (v) => ({ type: joinList(v) }),
      },
      {
        key: 'discipline',
        label: tr('Направление'),
        multiple: true,
        options: [
          { value: 'none', label: tr('Без направления'), special: true },
          ...src.disciplines.map((d) => ({
            value: d.id,
            label: d.name,
            depth: d.depth,
            keywords: d.code,
            prefix: <span className="ident text-muted-foreground">{d.code}</span>,
          })),
        ],
        selected: splitList(search.discipline),
        set: (v) => ({ discipline: joinList(v) ?? 'any' }),
      },
      {
        key: 'location',
        label: tr('Место'),
        multiple: false,
        options: [
          { value: 'none', label: tr('Без места'), special: true },
          ...src.locations.map((n) => ({
            value: n.path,
            label: n.name,
            depth: n.depth,
            keywords: `${n.code} ${n.path}`,
            prefix: <span className="ident text-muted-foreground">{n.code}</span>,
          })),
        ],
        selected: search.location !== 'any' ? [search.location] : [],
        set: (v) => ({ location: v[0] ?? 'any' }),
      },
      {
        key: 'reporter',
        label: tr('Автор'),
        multiple: true,
        options: people([]),
        selected: splitList(search.reporter),
        set: (v) => ({ reporter: joinList(v) }),
      },
      {
        key: 'tag',
        label: tr('Тег'),
        multiple: false,
        options: src.tags.map((t) => ({ value: t.tag, label: `#${t.tag}`, keywords: t.tag })),
        selected: search.tag ? [search.tag] : [],
        set: (v) => ({ tag: v[0] }),
      },
    ] satisfies Facet[]
  }, [search, src])
}

/** Подпись выбранного: одно значение — его название, несколько — число. */
function summary(f: Facet): string | null {
  if (!f.selected.length) return null
  if (f.selected.length > 1) return String(f.selected.length)
  const o = f.options.find((x) => x.value === f.selected[0])
  return o?.label ?? f.selected[0]!
}

const PRIMARY: FacetKey[] = ['status', 'assignee', 'due', 'priority']

function FacetButton({ facet, onChange, wide }: { facet: Facet; onChange: (patch: Partial<TaskSearch>) => void; wide?: boolean }) {
  const value = summary(facet)
  return (
    <FacetPicker
      title={facet.label}
      options={facet.options}
      selected={facet.selected}
      multiple={facet.multiple}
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

/** Поле поиска: пишет в URL с задержкой, Esc очищает. */
export function TaskSearchInput({ value, onChange, className }: { value: string | undefined; onChange: (q: string | undefined) => void; className?: string }) {
  const [text, setText] = useState(value ?? '')
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => setText(value ?? ''), [value])
  const push = (v: string) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => onChange(v.trim() || undefined), 300)
  }
  return (
    <label className={cn('flex h-10 items-center gap-2 rounded-md border bg-card px-2.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 md:h-8', className)}>
      <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <input
        type="search"
        className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        placeholder={tr('Название или номер')}
        aria-label={tr('Поиск задач по названию или номеру')}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          push(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && text) {
            e.preventDefault()
            setText('')
            onChange(undefined)
          }
        }}
      />
      {text && (
        <button
          type="button"
          className="rounded p-0.5 text-muted-foreground hover:text-foreground"
          aria-label={tr('Очистить поиск')}
          onClick={() => {
            setText('')
            onChange(undefined)
          }}
        >
          <X className="size-3.5" />
        </button>
      )}
    </label>
  )
}

/**
 * Фильтры списка. bar — строка кнопок на десктопе (основные + «Ещё фильтры»);
 * sheet — все фильтры столбиком в нижней панели на телефоне.
 */
export function TaskFilters({
  layout,
  search,
  setSearch,
  sources,
  trailing,
}: {
  layout: 'bar' | 'sheet'
  search: TaskSearch
  setSearch: (patch: Partial<TaskSearch>) => void
  sources: FilterSources
  trailing?: ReactNode
}) {
  const facets = useFacets(search, sources)
  const secondaryActive = facets.some((f) => !PRIMARY.includes(f.key) && f.selected.length > 0)
  const [moreOpen, setMore] = useState(false)
  const more = moreOpen || secondaryActive // заданный дополнительный фильтр всегда виден

  if (layout === 'sheet') {
    return (
      <div className="flex flex-col gap-2">
        {facets.map((f) => (
          <FacetButton key={f.key} facet={f} onChange={setSearch} wide />
        ))}
      </div>
    )
  }

  const visible = facets.filter((f) => more || PRIMARY.includes(f.key))
  return (
    <div className="flex flex-wrap items-center gap-2">
      <TaskSearchInput value={search.q} onChange={(q) => setSearch({ q })} className="w-56 lg:w-64" />
      {visible.map((f) => (
        <FacetButton key={f.key} facet={f} onChange={setSearch} />
      ))}
      {!more && (
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setMore(true)}>
          {tr('Ещё фильтры')}
        </Button>
      )}
      {trailing}
    </div>
  )
}

/** Строка активных фильтров: «Статус: В работе ×» и «Сбросить всё». */
export function ActiveFilterChips({
  search,
  setSearch,
  sources,
}: {
  search: TaskSearch
  setSearch: (patch: Partial<TaskSearch>) => void
  sources: FilterSources
}) {
  const facets = useFacets(search, sources)
  const chips: { id: string; text: string; clear: Partial<TaskSearch> }[] = []
  if (search.q) chips.push({ id: 'q', text: tr('Поиск: «{{q}}»', { q: search.q }), clear: { q: undefined } })
  for (const f of facets) {
    for (const v of f.selected) {
      const label = f.options.find((o) => o.value === v)?.label ?? v
      chips.push({ id: `${f.key}:${v}`, text: `${f.label}: ${label}`, clear: f.set(f.selected.filter((x) => x !== v)) })
    }
  }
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
            onClick={() => setSearch(c.clear)}
          >
            <X className="size-3.5" />
          </button>
        </span>
      ))}
      {chips.length > 1 && (
        <Button variant="ghost" size="xs" onClick={() => setSearch(CLEARED_FILTERS)}>
          {tr('Сбросить всё')}
        </Button>
      )}
    </div>
  )
}
