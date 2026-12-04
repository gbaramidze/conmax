import { tr } from '@/lib/tr'
import { currentLocale } from '@/lib/i18n'
import { todayISO } from '@/features/tasks/api'

const shortDate = new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'short' })
const shortDateYear = new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'short', year: 'numeric' })

/** Дата YYYY-MM-DD → «27 нояб.»; другой год — с годом. */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`)
  return (d.getFullYear() === new Date().getFullYear() ? shortDate : shortDateYear).format(d)
}

/** Сколько дней от сегодня до даты (отрицательное — в прошлом). */
export function daysFromToday(iso: string): number {
  const a = new Date(`${todayISO()}T12:00:00`).getTime()
  const b = new Date(`${iso.slice(0, 10)}T12:00:00`).getTime()
  return Math.round((b - a) / 86_400_000)
}

export type DueTone = 'none' | 'closed' | 'overdue' | 'soon' | 'later'

/** Срок словами: «просрочена на 3 дн.», «сегодня», «через 2 дн.» — и тон для цвета. */
export function dueInfo(t: { due_date: string | null; status_category: string }): { date: string; hint: string; tone: DueTone } {
  if (!t.due_date) return { date: '—', hint: '', tone: 'none' }
  const date = formatDay(t.due_date)
  if (t.status_category === 'done' || t.status_category === 'cancelled') return { date, hint: '', tone: 'closed' }
  const n = daysFromToday(t.due_date)
  if (n < 0) return { date, hint: tr('просрочена на {{n}} дн.', { n: -n }), tone: 'overdue' }
  if (n === 0) return { date, hint: tr('сегодня'), tone: 'soon' }
  if (n === 1) return { date, hint: tr('завтра'), tone: 'soon' }
  if (n <= 3) return { date, hint: tr('через {{n}} дн.', { n }), tone: 'soon' }
  return { date, hint: tr('через {{n}} дн.', { n }), tone: 'later' }
}

export const DUE_TONE_CLASS: Record<DueTone, string> = {
  none: 'text-muted-foreground',
  closed: 'text-muted-foreground',
  overdue: 'font-medium text-destructive',
  soon: 'font-medium text-amber-700 dark:text-amber-400',
  later: 'text-foreground',
}

/** «5 мин назад», «вчера», «3 дн. назад» — для «Изменена». */
export function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  const min = Math.round(diff / 60_000)
  if (min < 1) return tr('только что')
  if (min < 60) return tr('{{n}} мин назад', { n: min })
  const h = Math.round(min / 60)
  if (h < 24) return tr('{{n}} ч назад', { n: h })
  const d = Math.round(h / 24)
  if (d === 1) return tr('вчера')
  if (d < 30) return tr('{{n}} дн. назад', { n: d })
  return formatDay(iso)
}
