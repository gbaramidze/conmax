import { queryOptions } from '@tanstack/react-query'
import { addDays } from '@/features/calendar/dates'
import type { Answers, FormSchema } from '@/features/forms/schema'
import { supabase } from '@/lib/supabase'
import { trData } from '@/lib/tr'

// Блок «Отпуск»: период, дни и остаток за год. Те же правила проверяет база (`private.form_leave_ok`, миграция 188).
// Доки: 04-modules/32-forms.md

export interface LeaveValue {
  /** Первый и последний день, ГГГГ-ММ-ДД */
  from?: string
  to?: string
  /** Дни с оплатой и без */
  paid?: number
  unpaid?: number
}
export type LeaveKind = 'paid' | 'unpaid'
export type LeaveLimits = Record<LeaveKind, number>
/** Как в бланке: 24 дня с оплатой и 15 без */
export const DEFAULT_LIMITS: LeaveLimits = { paid: 24, unpaid: 15 }

const DAY = 86_400_000
const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`)

/** Календарных дней в периоде вместе с первым и последним; 0 — период не выбран или конец раньше начала. */
export function leaveLength(v: LeaveValue): number {
  if (!v.from || !v.to) return 0
  return Math.max(0, Math.round((at(v.to) - at(v.from)) / DAY) + 1)
}
/** Будние дни периода. Праздники не вычитаются: календаря праздников в системе нет. */
export function leaveWorkdays(v: LeaveValue): number {
  let n = 0
  for (let i = 0; i < Math.min(leaveLength(v), 999); i++) if (![0, 6].includes(new Date(at(addDays(v.from!, i))).getUTCDay())) n++
  return n
}
export const leaveDays = (v: LeaveValue) => (v.paid ?? 0) + (v.unpaid ?? 0)

/** Что не так: нет дат, конец раньше начала, не указаны дни, дней больше, чем в периоде. */
export function leaveProblem(v: LeaveValue | null | undefined): 'dates' | 'order' | 'days' | 'many' | null {
  if (!v?.from || !v.to) return 'dates'
  if (v.to < v.from) return 'order'
  if (leaveDays(v) < 1) return 'days'
  return leaveDays(v) > leaveLength(v) ? 'many' : null
}

/** Новые даты. Дни подсказываем по будням, пока человек не ввёл свои. */
export function withPeriod(v: LeaveValue, patch: Pick<LeaveValue, 'from' | 'to'>): LeaveValue {
  const next = { ...v, ...patch }
  const untouched = !v.unpaid && (!v.paid || v.paid === leaveWorkdays(v))
  return untouched ? { ...next, paid: leaveWorkdays(next) || undefined } : next
}

/** «Отпуск 11.01–15.01.2027». Хранится по-русски, показывается через `formTitle`. */
export function leaveTitle(v: LeaveValue | undefined): string {
  if (!v?.from || !v.to || v.to < v.from) return ''
  const [a, b] = [v.from, v.to].map((s) => s.split('-').reverse())
  if (v.from === v.to) return `Отпуск ${b.join('.')}`
  return `Отпуск ${a[2] === b[2] ? a.slice(0, 2).join('.') : a.join('.')}–${b.join('.')}`
}
/** Тему с датами отпуска переводим, остальные показываем как написаны. */
export const formTitle = (title: string) => (/^Отпуск \d/.test(title) ? trData(title) : title)

export const leaveField = (schema: FormSchema) => schema.fields.find((f) => f.type === 'leave')
/** Тему формы с отпуском человек не пишет: она собирается из дат. */
export function withLeaveTitle(schema: FormSchema, data: Answers): Answers {
  const leave = leaveField(schema)
  const subject = schema.fields.find((f) => f.type === 'subject')
  return leave && subject ? { ...data, [subject.id]: leaveTitle(data[leave.id] as LeaveValue | undefined) } : data
}

export interface LeaveUsed extends LeaveLimits {
  /** Дни из других заявлений, которые ещё ждут решения */
  waiting: LeaveLimits
}
/** Сколько дней года уже согласовано. Без записи — мои; с записью — её автора на момент решения. */
export const leaveUsedQuery = (projectId: string, year: number, record: string | null) =>
  queryOptions({
    queryKey: ['forms', projectId, 'leave', year, record],
    // заявление могли согласовать минуту назад
    staleTime: 0,
    queryFn: async (): Promise<LeaveUsed> => {
      const { data, error } = await supabase.rpc('form_leave_used', { p_year: year, p_record: record ?? undefined })
      if (error) throw error
      const r = data[0]
      return { paid: r.paid, unpaid: r.unpaid, waiting: { paid: r.waiting_paid, unpaid: r.waiting_unpaid } }
    },
  })
export const leaveLeft = (kind: LeaveKind, v: LeaveValue, limits: LeaveLimits, used: LeaveLimits) => limits[kind] - used[kind] - (v[kind] ?? 0)
