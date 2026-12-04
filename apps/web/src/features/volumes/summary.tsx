import { tr } from '@/lib/tr'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Clock, FileSpreadsheet, FileText, XCircle } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { LocationRow } from '@/features/locations/api'
import { progressHistoryQuery, type WorkItemRow } from '@/features/volumes/api'
import { BuildingChart, Heatmap, HistoryChart, SectionBars, StatusRing } from '@/features/volumes/charts'
import { GREEN } from '@/features/volumes/colors'
import { computeAttention, computeHistory, computeStats, fmtDate, headline, type Attention } from '@/features/volumes/stats'

/**
 * Обзор плана объёмов для человека, который зашёл впервые: итог одной фразой, плитки с главными цифрами,
 * «что требует внимания», графики (динамика, здание по этажам, разделы) и таблица «разделы × этажи».
 * Отсюда же — отчёт в PDF и выгрузка в Excel с теми же цифрами.
 */

const LEVEL: Record<Attention['level'], { icon: typeof CheckCircle2; color: string; label: string }> = {
  good: { icon: CheckCircle2, color: '#0aac23', label: tr('Хорошо') },
  warning: { icon: AlertTriangle, color: '#d48f00', label: tr('Внимание') },
  serious: { icon: Clock, color: '#e0703d', label: tr('Важно') },
  critical: { icon: XCircle, color: '#dc3c3d', label: tr('Срочно') },
}

const pct = (v: number) => `${Math.round(v)}%`

function Tile({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-lg border bg-card p-4 shadow-soft">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  )
}

function Card({ title, hint, children, className = '' }: { title: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-soft ${className}`} aria-label={title}>
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function AttentionItem({ a, onOpen }: { a: Attention; onOpen: (filter: { loc?: string; section?: string }) => void }) {
  const [open, setOpen] = useState(false)
  const L = LEVEL[a.level]
  const Icon = L.icon
  const details = a.details ?? []
  return (
    <li className="flex items-start gap-2 text-sm">
      <Icon className="mt-0.5 size-4 shrink-0" style={{ color: L.color }} aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span>
          <span className="sr-only">{L.label}: </span>
          {a.text}
          {details.length > 0 ? (
            <>
              {' '}
              <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex items-center gap-0.5 font-medium underline underline-offset-4">
                {open ? tr('Скрыть') : tr('Подробнее ({{n}})', { n: details.length })}
                {open ? <ChevronUp className="size-3.5" aria-hidden /> : <ChevronDown className="size-3.5" aria-hidden />}
              </button>
            </>
          ) : (
            a.filter && (
              <>
                {' '}
                <button type="button" onClick={() => onOpen(a.filter!)} className="font-medium underline underline-offset-4">
                  {tr('Показать')}
                </button>
              </>
            )
          )}
        </span>
        {open && (
          <ul className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-md border bg-muted/30">
            {details.map((d, k) => (
              <li key={k} className="flex items-start justify-between gap-3 px-3 py-2">
                <span className="min-w-0">
                  <span className="block font-medium">{d.title}</span>
                  {d.sub && <span className="block text-xs text-muted-foreground">{d.sub}</span>}
                </span>
                {d.filter && (
                  <Button variant="ghost" size="sm" className="shrink-0" onClick={() => onOpen(d.filter!)}>
                    {tr('Показать')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  )
}

export function VolumesSummary({
  project,
  items,
  locations,
  disciplineName,
  onOpen,
}: {
  project: { id: string; code: string; name: string }
  items: WorkItemRow[]
  locations: LocationRow[]
  disciplineName: (id: string | null) => string | null
  /** открыть список позиций с фильтром по месту и разделу */
  onOpen: (filter: { loc?: string; section?: string }) => void
}) {
  const [table, setTable] = useState(false)
  const [busy, setBusy] = useState<'pdf' | 'xlsx' | null>(null)
  const { data: entries = [] } = useQuery(progressHistoryQuery(project.id))

  const s = useMemo(() => computeStats(items, locations, disciplineName), [items, locations, disciplineName])
  const history = useMemo(() => computeHistory(items, entries), [items, entries])
  const asOf = history.length ? history[history.length - 1].date : null
  const attention = useMemo(() => computeAttention(s, asOf), [s, asOf])
  const last = history[history.length - 1]
  const prev = history[history.length - 2]

  if (s.total === 0) return null

  const download = async (kind: 'pdf' | 'xlsx') => {
    setBusy(kind)
    try {
      const input = { project, stats: s, history, attention, asOf, items, locations, disciplineName }
      if (kind === 'pdf') await (await import('@/features/volumes/report-pdf')).downloadVolumesPdf(input)
      else await (await import('@/features/volumes/report-xlsx')).downloadVolumesXlsx(input)
    } catch {
      toast.error(kind === 'pdf' ? tr('Не удалось сформировать PDF. Попробуйте ещё раз.') : tr('Не удалось сформировать файл Excel. Попробуйте ещё раз.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Итог словами и скачивание */}
      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-soft sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-prose text-base">{headline(s, asOf)}</p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" disabled={busy !== null} onClick={() => void download('pdf')} title={tr('Отчёт с графиками и таблицами для печати и отправки')}>
            <FileText />
            {busy === 'pdf' ? tr('Готовим…') : tr('Отчёт PDF')}
          </Button>
          <Button variant="outline" disabled={busy !== null} onClick={() => void download('xlsx')} title={tr('Сводка, разделы × этажи, виды работ и все позиции — по листам')}>
            <FileSpreadsheet />
            {busy === 'xlsx' ? tr('Готовим…') : 'Excel'}
          </Button>
        </div>
      </section>

      {/* Главные цифры */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile title={tr('Выполнено')}>
          <p className="text-3xl font-semibold tabular-nums">{pct(s.overall)}</p>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-r-full" style={{ width: `${s.overall}%`, background: GREEN.bar }} />
          </div>
          <p className="text-xs text-muted-foreground">{tr('в среднем по всем позициям плана')}</p>
        </Tile>
        <Tile title={tr('Позиции плана: {{n}}', { n: s.total })}>
          <StatusRing s={s} />
        </Tile>
        <Tile title={tr('Этажи')}>
          <ul className="flex flex-col gap-1 text-sm">
            <li className="flex justify-between">
              <span>{tr('Готовы полностью')}</span>
              <span className="font-medium tabular-nums">{s.floorsDone}</span>
            </li>
            <li className="flex justify-between">
              <span>{tr('В работе')}</span>
              <span className="font-medium tabular-nums">{s.floorsStarted}</span>
            </li>
            <li className="flex justify-between">
              <span>{tr('Не начаты')}</span>
              <span className="font-medium tabular-nums">{s.floorsNotStarted}</span>
            </li>
          </ul>
        </Tile>
        <Tile title={tr('Последний факт')}>
          <p className="text-2xl font-semibold tabular-nums">{asOf ? fmtDate(asOf) : '—'}</p>
          <p className="text-xs text-muted-foreground">
            {last && prev
              ? tr('+{{d}} п.п. с {{date}}', { d: (last.pct - prev.pct).toFixed(1).replace('.', ','), date: fmtDate(prev.date) })
              : asOf
                ? tr('первая сводка — с ней будем сравнивать следующие')
                : tr('факта ещё нет')}
          </p>
        </Tile>
      </div>

      {/* Что требует внимания */}
      {attention.length > 0 && (
        <Card title={tr('Что требует внимания')}>
          <ul className="flex flex-col gap-2">
            {attention.map((a, i) => (
              <AttentionItem key={i} a={a} onOpen={onOpen} />
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={tr('Динамика выполнения')} hint={tr('Общий процент по датам, когда вносился факт')}>
          <HistoryChart points={history} />
        </Card>
        <Card title={tr('Здание по этажам')} hint={tr('Снизу вверх; нажмите на этаж, чтобы увидеть его позиции')}>
          <BuildingChart floors={s.floors} onOpen={(loc) => onOpen({ loc })} />
        </Card>
      </div>

      <Card title={tr('По разделам')} hint={tr('Нажмите на раздел — откроются виды работ: сколько сделано из плана и на скольких местах готово')}>
        <SectionBars sections={s.sections} works={s.works} onOpen={(section) => onOpen({ section })} />
      </Card>

      <section className="flex flex-col gap-2">
        <button type="button" aria-expanded={table} onClick={() => setTable((v) => !v)} className="self-start text-sm font-medium underline underline-offset-4">
          {table ? tr('Скрыть таблицу «разделы × этажи»') : tr('Показать таблицу «разделы × этажи», как в Excel')}
        </button>
        {table && <Heatmap s={s} onOpen={onOpen} />}
      </section>

      <p className="text-xs text-muted-foreground">{tr('Процент — среднее выполнение позиций: каждая работа на каждом этаже весит одинаково, сделанное сверх плана не добавляет больше 100 %.')}</p>
    </div>
  )
}
