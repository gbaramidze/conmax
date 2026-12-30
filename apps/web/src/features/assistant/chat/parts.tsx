import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Line } from '@/features/assistant/chat/store'
import { formatDay } from '@/features/tasks/format'
import { currentLocale } from '@/lib/i18n'
import { tr } from '@/lib/tr'

/** Общее для карточек писем, советов и документов */

export const capital = (s: string) => s.charAt(0).toLocaleUpperCase(currentLocale()) + s.slice(1)

/** Сегодня — время, раньше — день */
export function received(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString(currentLocale(), { hour: '2-digit', minute: '2-digit' })
  return formatDay(d.toLocaleDateString('sv-SE'))
}

export const PERIODS: Record<string, string> = { today: tr('за сегодня'), yesterday: tr('за вчера'), week: tr('за 7 дней') }

export const Doubt = () => (
  <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-amber-800 dark:text-amber-300">
    <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
    {tr('сверьте с оригиналом')}
  </span>
)

export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-t px-3 py-2.5">
      <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
      {children}
    </div>
  )
}

export const Text = ({ line }: { line: Line }) => (
  <>
    {capital(line.text)}
    {!line.ok && <Doubt />}
  </>
)
