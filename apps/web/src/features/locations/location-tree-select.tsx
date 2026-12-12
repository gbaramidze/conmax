import { useQuery } from '@tanstack/react-query'
import { Check, ChevronDown, ChevronRight, Search, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ResponsivePicker, useFullscreenPicker } from '@/components/responsive-picker'
import { Button } from '@/components/ui/button'
import { flattenTree, locationLabel, locationsQuery, type LocationNode } from '@/features/locations/api'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

/** Больше стольких строк не рисуем: при широком поиске просим уточнить (в RTG1 больше 500 помещений). */
const RENDER_LIMIT = 300
const NONE_ROW = '__none__'

/** dim — родитель найденного, показан только ради пути */
type Row = { node: LocationNode; depth: number; match: boolean; dim: boolean } | { node: null; depth: 0; match: false; dim: false }

/**
 * Выбор места деревом: корпус › секция › этаж › помещение, любой глубины. Стрелка слева раскрывает уровень,
 * клик по названию выбирает узел любого уровня — этаж целиком или конкретное помещение.
 * Поиск по коду и названию показывает найденное вместе с цепочкой родителей; найденный этаж можно раскрыть.
 * Клавиши: ↑↓ — по строкам, → раскрыть, ← свернуть или к родителю, Enter — выбрать.
 *
 * multiple — несколько мест (задача на 1201, 1202, 1203 или на 2-й и 3-й этаж): галочки, окно не закрывается
 * при выборе, у свёрнутого узла видно, сколько внутри отмечено. Изменения отдаются в onValuesChange при закрытии,
 * в порядке выбора — первое место считается главным.
 */
export function LocationTreeSelect({
  projectId,
  value,
  onChange,
  noneLabel,
  trigger,
  title,
  ariaLabel = tr('Место'),
  searchPlaceholder = tr('Название или код помещения'),
  disabled,
  className,
  size = 'default',
  align = 'start',
  multiple = false,
  values,
  onValuesChange,
}: {
  projectId: string
  value?: string | null
  onChange?: (id: string | null) => void
  multiple?: boolean
  /** Выбранные места в режиме multiple, главное первым */
  values?: string[]
  onValuesChange?: (ids: string[]) => void
  /** Строка «пусто» (например, «Без места»); без неё снять выбор нельзя */
  noneLabel?: string
  /** Своя кнопка вместо стандартной */
  trigger?: ReactNode
  title?: string
  ariaLabel?: string
  searchPlaceholder?: string
  disabled?: boolean
  className?: string
  size?: 'default' | 'sm'
  align?: 'start' | 'end' | 'center'
}) {
  const { data: locationRows = [] } = useQuery(locationsQuery(projectId))
  const nodes = useMemo(() => flattenTree(locationRows), [locationRows])
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const childrenOf = useMemo(() => {
    const map = new Map<string | null, LocationNode[]>()
    for (const n of nodes) {
      const list = map.get(n.parent_id) ?? []
      list.push(n)
      map.set(n.parent_id, list)
    }
    return map
  }, [nodes])

  const [open, setOpen] = useState(false)
  const full = useFullscreenPicker()
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const browseExpanded = useRef<Set<string>>(new Set())
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const treeId = useId()

  // в режиме multiple правим черновик, наружу он уходит при закрытии окна
  const [draft, setDraft] = useState<string[]>([])
  const chosenSet = useMemo(() => new Set(multiple ? draft : value ? [value] : []), [multiple, draft, value])
  const focusId = multiple ? (values?.[0] ?? null) : (value ?? null)
  const selected = !multiple && value ? byId.get(value) : undefined
  const q = query.trim().toLowerCase()

  const ancestorsOf = (id: string | null | undefined): string[] => {
    const out: string[] = []
    let cur = id ? byId.get(id) : undefined
    while (cur?.parent_id) {
      out.push(cur.parent_id)
      cur = byId.get(cur.parent_id)
    }
    return out
  }

  const { matches, keep } = useMemo(() => {
    const matches = new Set<string>()
    const keep = new Set<string>()
    if (!q) return { matches, keep }
    for (const n of nodes) {
      if (`${n.code} ${n.name} ${n.path}`.toLowerCase().includes(q)) {
        matches.add(n.id)
        keep.add(n.id)
        let p = n.parent_id
        while (p && !keep.has(p)) {
          keep.add(p)
          p = byId.get(p)?.parent_id ?? null
        }
      }
    }
    return { matches, keep }
  }, [q, nodes, byId])

  // При открытии всё свёрнуто — этажи раскрывают сами; открыт только единственный корпус/секция, чтобы сразу видеть этажи
  // ready — раскрытие уже выставлено для этого открытия (до него строки ещё старые, и курсор ставить рано)
  const [ready, setReady] = useState(false)
  const needsPosition = useRef(false)
  useEffect(() => {
    if (!open) {
      setReady(false)
      return
    }
    const next = new Set<string>()
    let level = childrenOf.get(null) ?? []
    while (level.length === 1 && childrenOf.has(level[0]!.id)) {
      next.add(level[0]!.id)
      level = childrenOf.get(level[0]!.id) ?? []
    }
    browseExpanded.current = next
    setExpanded(next)
    setQuery('')
    if (multiple) setDraft((values ?? []).filter((id) => byId.has(id)))
    needsPosition.current = true
    setReady(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Поиск раскрывает родителей найденного; после очистки поиска возвращается прежнее раскрытие
  useEffect(() => {
    if (!open) return
    if (q) setExpanded(new Set([...keep].filter((id) => !matches.has(id))))
    else setExpanded(new Set(browseExpanded.current))
    setActive(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const rows: Row[] = useMemo(() => {
    const out: Row[] = []
    if (noneLabel && !q && !multiple) out.push({ node: null, depth: 0, match: false, dim: false })
    const walk = (parent: string | null, depth: number, all: boolean) => {
      for (const n of childrenOf.get(parent) ?? []) {
        if (out.length > RENDER_LIMIT) return
        if (q && !all && !keep.has(n.id)) continue
        const match = !!q && matches.has(n.id)
        out.push({ node: n, depth, match, dim: !!q && !match && !all })
        // внутри найденного узла (например, этажа) после раскрытия видно всё содержимое
        if (expanded.has(n.id)) walk(n.id, depth + 1, all || match)
      }
    }
    walk(null, 0, false)
    return out
  }, [noneLabel, q, childrenOf, keep, matches, expanded, multiple])
  const overflow = rows.length > RENDER_LIMIT
  const shown = overflow ? rows.slice(0, RENDER_LIMIT) : rows

  // после открытия курсор встаёт на выбранное место, а если оно внутри свёрнутого этажа — на этот этаж
  useEffect(() => {
    if (!open || !ready || q || !needsPosition.current) return
    const targets = focusId ? [focusId, ...ancestorsOf(focusId)] : []
    let i = focusId ? -1 : shown.findIndex((r) => !r.node)
    for (const id of targets) {
      i = shown.findIndex((r) => r.node?.id === id)
      if (i >= 0) break
    }
    if (i >= 0 || !focusId) {
      setActive(Math.max(0, i))
      needsPosition.current = false
    }
    // ancestorsOf зависит только от byId, а он входит в shown
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ready, q, shown, focusId])

  // прокрутка к строке — через кадр: сразу после открытия высота списка ещё не задана (её даёт размещение всплывающего окна)
  useEffect(() => {
    if (!open) return
    const scroll = () => listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
    scroll()
    const t = window.setTimeout(scroll, 60)
    return () => window.clearTimeout(t)
  }, [active, open])

  const setNodeOpen = (id: string, on: boolean) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      if (!q) browseExpanded.current = next
      return next
    })
  }

  // сколько отмечено внутри узла — видно и у свёрнутого этажа
  const insideCount = useMemo(() => {
    const map = new Map<string, number>()
    if (!multiple) return map
    for (const id of draft) {
      let cur = byId.get(id)
      while (cur?.parent_id) {
        map.set(cur.parent_id, (map.get(cur.parent_id) ?? 0) + 1)
        cur = byId.get(cur.parent_id)
      }
    }
    return map
  }, [multiple, draft, byId])

  const commit = () => {
    const before = values ?? []
    if (draft.length !== before.length || draft.some((id, i) => id !== before[i])) onValuesChange?.(draft)
  }
  const openChange = (o: boolean) => {
    if (o && disabled) return
    if (!o && open && multiple) commit()
    setOpen(o)
  }

  const pick = (id: string | null) => {
    if (multiple) {
      if (id) setDraft((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]))
      return
    }
    onChange?.(id)
    setOpen(false)
  }

  const onKey = (e: KeyboardEvent) => {
    const row = shown[active]
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(shown.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (row) pick(row.node?.id ?? null)
    } else if (e.key === 'ArrowRight' && row?.node && childrenOf.has(row.node.id)) {
      if (query && (e.target as HTMLInputElement).selectionStart !== query.length) return
      e.preventDefault()
      if (!expanded.has(row.node.id)) setNodeOpen(row.node.id, true)
      else setActive(active + 1)
    } else if (e.key === 'ArrowLeft' && row?.node) {
      if (query && (e.target as HTMLInputElement).selectionStart !== query.length) return
      e.preventDefault()
      if (expanded.has(row.node.id)) setNodeOpen(row.node.id, false)
      else {
        const parent = shown.findIndex((r) => r.node?.id === row.node!.parent_id)
        if (parent >= 0) setActive(parent)
      }
    }
  }

  const label = selected ? locationLabel(selected.path, locationRows) : null
  const multiNodes = multiple ? (values ?? []).map((id) => byId.get(id)).filter((n): n is LocationNode => !!n) : []
  const multiTitle = multiNodes.map((n) => locationLabel(n.path, locationRows)).join('\n')

  return (
    <ResponsivePicker
      open={open}
      onOpenChange={openChange}
      title={title ?? ariaLabel}
      align={align}
      contentClassName="flex w-[max(var(--radix-popover-trigger-width),20rem)] max-w-[calc(100vw-1rem)] flex-col gap-1 p-1.5"
      trigger={
        trigger ?? (
          <button
            type="button"
            disabled={disabled}
            aria-label={ariaLabel}
            aria-haspopup="tree"
            aria-expanded={open}
            title={(multiple ? multiTitle : label) || undefined}
            className={cn(
              'flex w-full min-w-0 items-center gap-2 rounded-md border bg-background text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
              size === 'sm' ? 'h-8 px-2' : 'h-9 px-3',
              className,
            )}
          >
            {multiple && multiNodes.length > 1 ? (
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="shrink-0 rounded bg-muted px-1.5 text-xs font-medium tabular-nums">{multiNodes.length}</span>
                <span className="truncate">{multiNodes.map((n) => n.name).join(', ')}</span>
              </span>
            ) : multiple && multiNodes.length === 1 ? (
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="ident shrink-0 text-muted-foreground">{multiNodes[0]!.code}</span>
                <span className="truncate">{locationLabel(multiNodes[0]!.path, locationRows)}</span>
              </span>
            ) : selected ? (
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="ident shrink-0 text-muted-foreground">{selected.code}</span>
                <span className="truncate">{label}</span>
              </span>
            ) : (
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{noneLabel ?? (multiple ? tr('Выберите места') : tr('Выберите место'))}</span>
            )}
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        )
      }
    >
        {title && !full && <p className="px-2 pt-1 text-xs font-medium text-muted-foreground">{title}</p>}
        <label className="flex shrink-0 items-center gap-2 rounded-md border px-2 focus-within:border-ring">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input
            autoFocus={!full}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
            role="combobox"
            aria-expanded
            aria-controls={treeId}
            aria-label={searchPlaceholder}
            placeholder={searchPlaceholder}
            className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:h-9 md:text-sm"
          />
          {query && (
            <button type="button" aria-label={tr('Очистить поиск')} onClick={() => setQuery('')} className="grid size-7 place-items-center rounded text-muted-foreground hover:bg-muted">
              <X className="size-4" />
            </button>
          )}
        </label>

        <div
          ref={listRef}
          id={treeId}
          role="tree"
          aria-label={ariaLabel}
          className={cn('overflow-y-auto overscroll-contain', full ? 'min-h-0 flex-1' : 'max-h-[min(24rem,calc(var(--radix-popover-content-available-height)-5rem))]')}
        >
          {shown.map((r, i) => {
            if (!r.node) {
              return (
                <div
                  key={NONE_ROW}
                  data-i={i}
                  role="treeitem"
                  aria-selected={value === null}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(null)}
                  className={cn('mb-1 flex min-h-11 cursor-pointer md:min-h-9 items-center gap-2 rounded-md border-b px-2 text-sm text-muted-foreground', i === active && 'bg-accent')}
                >
                  <span className="min-w-0 flex-1 truncate">{noneLabel}</span>
                  {value === null && <Check className="size-4 shrink-0 text-foreground" aria-hidden />}
                </div>
              )
            }
            const n = r.node
            const kids = childrenOf.get(n.id)?.length ?? 0
            const isOpen = expanded.has(n.id)
            const isSel = chosenSet.has(n.id)
            const inside = insideCount.get(n.id) ?? 0
            return (
              <div
                key={n.id}
                data-i={i}
                role="treeitem"
                aria-level={r.depth + 1}
                aria-expanded={kids ? isOpen : undefined}
                aria-selected={isSel}
                aria-checked={multiple ? isSel : undefined}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(n.id)}
                className={cn('flex min-h-11 cursor-pointer items-center gap-1 rounded-md pr-2 text-sm md:min-h-9', i === active && 'bg-accent', isSel && 'font-medium')}
                style={{ paddingLeft: 4 + r.depth * 16 }}
              >
                {kids > 0 ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={isOpen ? tr('Свернуть {{name}}', { name: n.name }) : tr('Раскрыть {{name}}', { name: n.name })}
                    onClick={(e) => {
                      e.stopPropagation()
                      setNodeOpen(n.id, !isOpen)
                      setActive(i)
                    }}
                    className="grid size-10 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground md:size-7"
                  >
                    <ChevronRight className={cn('size-4 transition-transform', isOpen && 'rotate-90')} aria-hidden />
                  </button>
                ) : (
                  <span className="size-10 shrink-0 md:size-7" aria-hidden />
                )}
                {multiple && (
                  <span
                    aria-hidden
                    className={cn('mr-1 flex size-5 shrink-0 items-center justify-center rounded border md:size-4', isSel ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-background')}
                  >
                    {isSel && <Check className="size-3.5" />}
                  </span>
                )}
                <span className={cn('ident shrink-0 text-muted-foreground', r.match && 'text-foreground')}>{n.code}</span>
                <span className={cn('min-w-0 flex-1 truncate', r.dim && 'text-muted-foreground')}>{n.name}</span>
                {inside > 0 && (
                  <span className="shrink-0 rounded-full bg-primary/15 px-1.5 text-xs font-medium tabular-nums text-foreground" title={tr('Отмечено внутри: {{n}}', { n: inside })}>
                    {inside}
                  </span>
                )}
                {kids > 0 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{kids}</span>}
                {isSel && !multiple && <Check className="size-4 shrink-0" aria-hidden />}
              </div>
            )
          })}
          {q && matches.size === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">{tr('Ничего не найдено')}</p>}
          {!q && nodes.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">{tr('В проекте пока нет мест.')}</p>}
          {overflow && <p className="px-2 py-2 text-xs text-muted-foreground">{tr('Показаны первые {{n}}. Уточните поиск.', { n: RENDER_LIMIT })}</p>}
        </div>
        {multiple && (
          <div className="flex shrink-0 items-center gap-2 border-t px-1 pt-1.5">
            <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{tr('Выбрано: {{n}}', { n: draft.length })}</span>
            {draft.length > 0 && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setDraft([])}>
                {tr('Снять все')}
              </Button>
            )}
            <Button type="button" size="sm" className="max-md:h-10 max-md:px-5" onClick={() => openChange(false)}>
              {tr('Готово')}
            </Button>
          </div>
        )}
    </ResponsivePicker>
  )
}
