import { z } from 'zod'
import { addDays, addMonths, firstOfMonth, todayIso } from '@/features/calendar/dates'
import { disciplineSubtreeIds, type DisciplineRow } from '@/features/disciplines/api'
import { isOpenForm, type FormRow, type FormStatus } from '@/features/forms/api'
import type { LocationRow } from '@/features/locations/api'
import { DUE_FILTERS, type DueFilter } from '@/features/tasks/api'
import { splitList } from '@/features/tasks/list-search'

// Состояние реестра форм живёт в адресе страницы: ссылкой на отфильтрованный список можно поделиться.
// Несколько значений пишутся через запятую. Доки: 04-modules/32-forms.md

export const FORM_VIEWS = ['open', 'mine', 'closed', 'all'] as const
export type FormView = (typeof FORM_VIEWS)[number]
export const PERIODS = ['today', 'd7', 'd30', 'month', 'prev'] as const
export type PeriodPreset = (typeof PERIODS)[number]

const text = z.string().optional().catch(undefined)
export const formSearchSchema = z.object({
  show: z.enum(FORM_VIEWS).optional().catch(undefined),
  template: text,
  status: text,
  author: text,
  place: text, // путь узла структуры
  discipline: text,
  priority: text,
  due: z.enum(DUE_FILTERS).optional().catch(undefined),
  period: text, // вариант из PERIODS или «с..по»: 2026-12-01..2026-12-15, любая сторона может быть пустой
  q: text,
})
export type FormSearch = z.infer<typeof formSearchSchema>

export const CLEARED_FORM_FILTERS = {
  template: undefined,
  status: undefined,
  author: undefined,
  place: undefined,
  discipline: undefined,
  priority: undefined,
  due: undefined,
  period: undefined,
  q: undefined,
} satisfies Partial<FormSearch>
/** Сколько фильтров задано; вкладка и поиск не считаются — их видно и так. */
export const formFilterCount = (s: FormSearch) => [s.template, s.status, s.author, s.place, s.discipline, s.priority, s.due, s.period].filter(Boolean).length

const OPEN: FormStatus[] = ['draft', 'approval', 'issued', 'in_progress', 'done']
// выданная форма без исполнения тоже закончена, поэтому «Выдано» бывает на обеих вкладках
const CLOSED: FormStatus[] = ['issued', 'closed', 'cancelled']
/** Статусы, которые бывают на вкладке: «Закрыто» среди открытых не предлагаем. */
export const viewStatuses = (view: FormView): FormStatus[] => (view === 'open' ? OPEN : view === 'closed' ? CLOSED : [...new Set([...OPEN, ...CLOSED])])

const RANGE = /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/
export interface Range {
  from: string
  to: string
}
/** Период → даты включительно; пустая строка — без границы. Непонятное значение из адреса не фильтрует. */
export function periodRange(period: string | undefined, today = todayIso()): Range {
  switch (period as PeriodPreset | undefined) {
    case 'today':
      return { from: today, to: today }
    case 'd7':
      return { from: addDays(today, -6), to: today }
    case 'd30':
      return { from: addDays(today, -29), to: today }
    case 'month':
      return { from: firstOfMonth(today), to: today }
    case 'prev':
      return { from: addMonths(firstOfMonth(today), -1), to: addDays(firstOfMonth(today), -1) }
  }
  const m = RANGE.exec(period ?? '')
  return { from: m?.[1] ?? '', to: m?.[2] ?? '' }
}
export const joinRange = (r: Range): string | undefined => (r.from || r.to ? `${r.from}..${r.to}` : undefined)

/** День формы в списке: когда выдана, у черновика — когда создана. По местному времени. */
export const formDay = (r: Pick<FormRow, 'issued_at' | 'created_at'>) => new Date(r.issued_at ?? r.created_at).toLocaleDateString('sv')

export const overdue = (r: FormRow, today = todayIso()) => !!r.due_date && r.due_date < today && ['issued', 'in_progress'].includes(r.status) && r.flow !== 'register'

function dueMatches(r: FormRow, due: DueFilter, today: string): boolean {
  if (due === 'overdue') return overdue(r, today)
  if (due === 'none') return !r.due_date
  if (!r.due_date || !isOpenForm(r)) return false
  return due === 'today' ? r.due_date === today : r.due_date >= today && r.due_date <= addDays(today, due === 'week' ? 7 : 30)
}

/** Форма касается места: выбрано оно само, что-то внутри него или то, внутри чего оно находится. «Весь проект» касается любого. */
function placeMatcher(place: string, locations: LocationRow[]): (r: FormRow) => boolean {
  const hit = new Set(locations.filter((l) => l.path === place || l.path.startsWith(`${place}.`) || place.startsWith(`${l.path}.`)).map((l) => l.id))
  return (r) => r.whole_project || r.location_ids.some((id) => hit.has(id))
}

/** Все условия, кроме вкладки. */
export function formMatcher(s: FormSearch, ctx: { locations: LocationRow[]; disciplines: DisciplineRow[]; today?: string }): (r: FormRow) => boolean {
  const today = ctx.today ?? todayIso()
  const has = (list: string | undefined, get: (r: FormRow) => string | null) => {
    const set = new Set(splitList(list))
    return (r: FormRow) => set.size === 0 || set.has(get(r) ?? 'none')
  }
  const disc = splitList(s.discipline)
  const discIds = new Set(disc.flatMap((id) => (id === 'none' ? ['none'] : disciplineSubtreeIds(ctx.disciplines, id))))
  const { from, to } = periodRange(s.period, today)
  const needle = (s.q ?? '').trim().toLowerCase()
  const tests: ((r: FormRow) => boolean)[] = [
    has(s.template, (r) => r.template_id),
    has(s.status, (r) => r.status),
    has(s.author, (r) => r.created_by),
    has(s.priority, (r) => r.priority),
  ]
  if (discIds.size) tests.push((r) => discIds.has(r.discipline_id ?? 'none'))
  if (s.place) tests.push(placeMatcher(s.place, ctx.locations))
  if (s.due) tests.push((r) => dueMatches(r, s.due!, today))
  if (from || to) tests.push((r) => (!from || formDay(r) >= from) && (!to || formDay(r) <= to))
  if (needle) tests.push((r) => `${r.key ?? ''} ${r.title} ${r.author?.full_name ?? ''}`.toLowerCase().includes(needle))
  return (r) => tests.every((t) => t(r))
}
