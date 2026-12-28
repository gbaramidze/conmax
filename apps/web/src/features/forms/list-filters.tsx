import { SlidersHorizontal } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DatePicker } from '@/components/ui/date-picker'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { flattenDisciplines, type DisciplineRow } from '@/features/disciplines/api'
import { FORM_STATUSES, type FormRow, type FormTemplate } from '@/features/forms/api'
import { CLEARED_FORM_FILTERS, formFilterCount, joinRange, periodRange, PERIODS, viewStatuses, type FormSearch, type FormView, type PeriodPreset } from '@/features/forms/list-search'
import { PRIORITIES, PRIORITY_LABELS } from '@/features/forms/schema'
import { flattenTree, type LocationRow } from '@/features/locations/api'
import { DUE_FILTER_LABELS, DUE_FILTERS, type DueFilter } from '@/features/tasks/api'
import { FacetButton, FacetChips, type Facet } from '@/features/tasks/facet-bar'
import { TaskSearchInput } from '@/features/tasks/list-filters'
import { joinList, splitList } from '@/features/tasks/list-search'
import { currentLocale } from '@/lib/i18n'
import { tr, trData } from '@/lib/tr'

const PERIOD_LABELS: Record<PeriodPreset, string> = {
  today: tr('Сегодня'),
  d7: tr('Последние 7 дней'),
  d30: tr('Последние 30 дней'),
  month: tr('Этот месяц'),
  prev: tr('Прошлый месяц'),
}

export interface FormFilterSources {
  rows: FormRow[]
  templates: FormTemplate[]
  locations: LocationRow[]
  disciplines: DisciplineRow[]
  me: string
}

type Set = (patch: Partial<FormSearch>) => void

function rangeText(period: string): string {
  const { from, to } = periodRange(period)
  const f = new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'short', year: 'numeric' })
  const d = (s: string) => f.format(new Date(`${s}T00:00:00`))
  return from && to ? `${d(from)} – ${d(to)}` : from ? tr('с {{d}}', { d: d(from) }) : to ? tr('по {{d}}', { d: d(to) }) : period
}

/** Фильтры реестра. Место, вид работ, срок и приоритет видны, только если такие блоки есть в формах проекта. */
export function useFormFacets(search: FormSearch, view: FormView, src: FormFilterSources, set: Set): Facet<FormSearch>[] {
  return useMemo(() => {
    const { rows, templates, me } = src
    // подрядчику шаблоны не видны, а архивные нужны для старых записей — поэтому добавляем формы из самих записей
    const forms = new Map(rows.map((r) => [r.template_id, r.template_name]))
    for (const t of templates) forms.set(t.id, t.name)
    const authors = new Map(rows.flatMap((r) => (r.author ? [[r.author.id, r.author.full_name] as const] : [])))
    const mine = authors.get(me)
    authors.delete(me)
    const blocks = new Set(templates.flatMap((t) => t.schema.fields.map((f) => f.type)))
    const range = PERIODS.includes(search.period as PeriodPreset) ? { from: '', to: '' } : periodRange(search.period)

    const list: (Facet<FormSearch> | false)[] = [
      forms.size > 1 && {
        key: 'template',
        label: tr('Форма'),
        multiple: true,
        options: [...forms].map(([value, name]) => ({ value, label: trData(name) })).sort((a, b) => a.label.localeCompare(b.label)),
        selected: splitList(search.template),
        set: (v) => ({ template: joinList(v) }),
      },
      {
        key: 'status',
        label: tr('Статус'),
        multiple: true,
        options: viewStatuses(view).map((s) => ({ value: s, label: FORM_STATUSES[s] })),
        selected: splitList(search.status),
        set: (v) => ({ status: joinList(v) }),
      },
      {
        key: 'author',
        label: tr('Автор'),
        multiple: true,
        options: [
          ...(mine ? [{ value: me, label: tr('Я ({{name}})', { name: mine }), special: true }] : []),
          ...[...authors].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
        ],
        selected: splitList(search.author),
        set: (v) => ({ author: joinList(v) }),
      },
      {
        key: 'period',
        label: tr('Период'),
        multiple: false,
        options: PERIODS.map((p) => ({ value: p, label: PERIOD_LABELS[p] })),
        selected: search.period ? [search.period] : [],
        set: (v) => ({ period: v[0] }),
        valueLabel: rangeText,
        footer: (
          <div className="flex flex-col gap-1.5 border-t px-2 pb-1 pt-2">
            <p className="text-xs font-medium text-muted-foreground">{tr('Свой период')}</p>
            <div className="grid grid-cols-2 gap-1.5">
              <DatePicker value={range.from} max={range.to || undefined} onChange={(from) => set({ period: joinRange({ ...range, from }) })} aria-label={tr('Период с даты')} placeholder={tr('С')} className="w-full min-w-0" />
              <DatePicker value={range.to} min={range.from || undefined} onChange={(to) => set({ period: joinRange({ ...range, to }) })} aria-label={tr('Период по дату')} placeholder={tr('по')} className="w-full min-w-0" />
            </div>
          </div>
        ),
      },
      (blocks.has('location') || rows.some((r) => r.whole_project || r.location_ids.length > 0)) && {
        key: 'place',
        label: tr('Место'),
        multiple: false,
        options: flattenTree(src.locations).map((n) => ({
          value: n.path,
          label: trData(n.name),
          depth: n.depth,
          keywords: `${n.code} ${n.path}`,
          prefix: <span className="ident text-muted-foreground">{n.code}</span>,
        })),
        selected: search.place ? [search.place] : [],
        set: (v) => ({ place: v[0] }),
      },
      (blocks.has('discipline') || rows.some((r) => r.discipline_id)) && {
        key: 'discipline',
        label: tr('Вид работ'),
        multiple: true,
        options: [
          { value: 'none', label: tr('Не указан'), special: true },
          ...flattenDisciplines(src.disciplines).map((d) => ({ value: d.id, label: trData(d.name), depth: d.depth, keywords: d.code, prefix: <span className="ident text-muted-foreground">{d.code}</span> })),
        ],
        selected: splitList(search.discipline),
        set: (v) => ({ discipline: joinList(v) }),
      },
      (blocks.has('due') || rows.some((r) => r.due_date)) && {
        key: 'due',
        label: tr('Срок'),
        multiple: false,
        options: DUE_FILTERS.map((d) => ({ value: d, label: DUE_FILTER_LABELS[d] })),
        selected: search.due ? [search.due] : [],
        set: (v) => ({ due: v[0] as DueFilter | undefined }),
      },
      (blocks.has('priority') || rows.some((r) => r.priority)) && {
        key: 'priority',
        label: tr('Приоритет'),
        multiple: true,
        options: [...PRIORITIES].reverse().map((p) => ({ value: p, label: PRIORITY_LABELS[p] })),
        selected: splitList(search.priority),
        set: (v) => ({ priority: joinList(v) }),
      },
    ]
    return list.filter((f) => f !== false)
  }, [search, view, src, set])
}

const SECONDARY = ['discipline', 'due', 'priority']

export function FormFilters({ facets, search, set, found }: { facets: Facet<FormSearch>[]; search: FormSearch; set: Set; found: number }) {
  const [moreOpen, setMore] = useState(false)
  const [sheet, setSheet] = useState(false)
  const count = formFilterCount(search)
  const clear = () => set(CLEARED_FORM_FILTERS)
  const extra = facets.filter((f) => SECONDARY.includes(f.key))
  const more = moreOpen || extra.some((f) => f.selected.length > 0) // заданный дополнительный фильтр всегда виден
  const input = (className: string) => <TaskSearchInput value={search.q} onChange={(q) => set({ q })} placeholder={tr('Номер, тема, автор')} label={tr('Поиск')} className={className} />
  return (
    <>
      <div className="hidden flex-wrap items-center gap-2 md:flex">
        {input('w-56 lg:w-64')}
        {facets
          .filter((f) => more || !extra.includes(f))
          .map((f) => (
            <FacetButton key={f.key} facet={f} onChange={set} />
          ))}
        {!more && extra.length > 0 && (
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setMore(true)}>
            {tr('Ещё фильтры')}
          </Button>
        )}
      </div>

      <div className="flex items-center gap-2 md:hidden">
        {input('min-w-0 flex-1')}
        <Button variant="outline" size="icon" className="relative shrink-0" aria-label={tr('Фильтры')} onClick={() => setSheet(true)}>
          <SlidersHorizontal />
          {count > 0 && <span className="absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-full bg-signal text-xs font-semibold text-signal-foreground">{count}</span>}
        </Button>
      </div>

      {(count > 0 || search.q) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {tr('Найдено форм: {{n}}', { n: found })}
          </p>
          <FacetChips facets={facets} query={search.q} clearQuery={{ q: undefined }} onChange={set} onClear={clear} />
        </div>
      )}

      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent side="bottom" className="max-h-[90svh] overflow-y-auto rounded-t-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:hidden">
          <SheetHeader className="p-0">
            <SheetTitle>{tr('Фильтры')}</SheetTitle>
            <SheetDescription>{tr('Выберите, какие формы показать.')}</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-2">
            {facets.map((f) => (
              <FacetButton key={f.key} facet={f} onChange={set} wide />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {count > 0 && (
              <Button size="lg" variant="outline" onClick={clear}>
                {tr('Сбросить')}
              </Button>
            )}
            <Button size="lg" className="flex-1" onClick={() => setSheet(false)}>
              {tr('Показать форм: {{n}}', { n: found })}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
