import { Link } from '@tanstack/react-router'
import { ArrowRight, Loader2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { moreRows } from '@/features/assistant/chat/api'
import type { Card } from '@/features/assistant/chat/store'
import { INSPECTION_STATUSES, REPORT_STATUSES } from '@/features/inspections/api'
import { MEETING_STATUS_LABELS } from '@/features/meetings/api'
import { ORG_KIND_LABELS } from '@/features/people/api'
import { REQUEST_STATUSES } from '@/features/procurement/api'
import { DUE_TONE_CLASS, dueInfo, formatDay } from '@/features/tasks/format'
import { currentLocale } from '@/lib/i18n'
import { tr, trData } from '@/lib/tr'
import { cn } from '@/lib/utils'

/** Карточки ответа: списки, сроки и имена берутся прямо из данных базы, модель к ним не прикасается. */

type Json = Record<string, unknown>
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0))
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : [])

/** Время из базы уже в часовом поясе человека: «2026-12-29 12:00» */
function when(v: unknown): string {
  const s = str(v)
  if (s.length < 16) return s ? formatDay(s) : ''
  const time = new Date(`${s.slice(0, 10)}T${s.slice(11, 16)}:00`).toLocaleTimeString(currentLocale(), { hour: '2-digit', minute: '2-digit' })
  return `${formatDay(s)}, ${time}`
}

/** Ссылка из базы («/projects/ZK7/task/ZK7-T-3?x=1»). На телефоне чат на весь экран, поэтому переход его закрывает. */
export function DataLink({ href, className, onGo, children }: { href: string; className?: string; onGo: () => void; children: ReactNode }) {
  const url = new URL(href, window.location.origin)
  return (
    <Link to={url.pathname as never} search={Object.fromEntries(url.searchParams) as never} onClick={onGo} className={className}>
      {children}
    </Link>
  )
}

interface Row { id: string; href?: string; code?: string; title: string; note?: string; side?: string; sideClass?: string }

const TASK_TITLES: Record<string, string> = {
  open: tr('Открытые задачи'),
  in_progress: tr('Задачи в работе'),
  blocked: tr('Заблокированные задачи'),
  overdue: tr('Просроченные задачи'),
  done: tr('Выполненные задачи'),
  all: tr('Все задачи'),
}
const SCHEDULE_TITLES: Record<string, string> = {
  not_finished: tr('Незавершённые работы графика'),
  late: tr('Отстающие работы графика'),
  in_progress: tr('Работы графика, которые идут'),
  due_not_started: tr('Работы, которые уже должны были начаться'),
  starting_soon: tr('Работы, которые скоро начнутся'),
  critical: tr('Работы критического пути'),
  done: tr('Завершённые работы графика'),
  all: tr('Все работы графика'),
}
const PROGRESS_TITLES: Record<string, string> = {
  not_done: tr('Незавершённые объёмы'),
  not_started: tr('Объёмы, которые не начаты'),
  in_progress: tr('Объёмы в работе'),
  late: tr('Отстающие объёмы'),
  waiting_approval: tr('Объёмы, которые ждут подтверждения'),
  disputed: tr('Объёмы с расхождением'),
  done: tr('Выполненные объёмы'),
  all: tr('Все объёмы'),
}
const REQUEST_TITLES: Record<string, string> = {
  active: tr('Заявки на закупку в работе'),
  waiting_me: tr('Заявки, которые ждут вас'),
  delivered: tr('Полученные заявки'),
  closed: tr('Закрытые заявки'),
  all: tr('Все заявки на закупку'),
}

const taskRow = (t: Json): Row => {
  const due = dueInfo({ due_date: str(t.due_date) || null, status_category: str(t.status_category) })
  return {
    id: str(t.key),
    href: str(t.link),
    code: str(t.key),
    title: str(t.title),
    note: [str(t.assignee), trData(str(t.place)), due.tone === 'overdue' ? due.hint : ''].filter(Boolean).join(' · '),
    side: due.date,
    sideClass: DUE_TONE_CLASS[due.tone],
  }
}

/** Заголовок называет запрос: так сразу видно, если помощник понял вопрос не так */
function headOf({ tool, args, data }: Card): string {
  const place = trData(str(data.place)) || str(args.place)
  const query = str(args.query) && `«${str(args.query)}»`
  const tail = (...own: string[]) => [...own, place, query, str(args.project)]
  const parts = (() => {
    switch (tool) {
      case 'my_tasks':
        return [args.overdue_only ? tr('Ваши просроченные задачи') : tr('Ваши открытые задачи'), str(args.project) || tr('все проекты')]
      case 'search_tasks':
        return [TASK_TITLES[str(args.status) || 'open'], ...tail(args.assignee === 'me' ? tr('ваши') : str(args.assignee))]
      case 'field_notes':
        return [args.status === 'all' ? tr('Все заметки') : args.status === 'done' ? tr('Закрытые заметки') : tr('Открытые заметки'), ...tail(args.to_me ? tr('адресованы вам') : '')]
      case 'meetings':
        return [args.when === 'upcoming' ? tr('Предстоящие совещания') : args.when === 'past' ? tr('Прошедшие совещания') : tr('Все совещания'), ...tail()]
      case 'schedule':
        return [SCHEDULE_TITLES[str(args.state) || 'not_finished'], ...tail()]
      case 'work_progress':
        return [PROGRESS_TITLES[str(args.state) || 'not_done'], ...tail()]
      case 'purchase_requests':
        return [REQUEST_TITLES[str(args.show) || 'active'], ...tail()]
      case 'inspections':
        return [args.open_remarks_only ? tr('Инспекции с открытыми замечаниями') : tr('Инспекции'), ...tail()]
      case 'contractors':
        return [tr('Компании проекта'), ...tail()]
    }
    return [str(args.project)]
  })()
  return parts.filter(Boolean).join(' · ')
}

function rowOf(tool: string, r: Json, i: number): Row {
  switch (tool) {
    case 'my_tasks':
    case 'search_tasks':
      return taskRow(r)
    case 'field_notes':
      return { id: str(r.link) || String(i), href: str(r.link), title: str(r.text), note: [str(r.author), trData(str(r.place)), when(r.created_at)].filter(Boolean).join(' · ') }
    case 'meetings':
      return {
        id: str(r.key), href: str(r.link), code: str(r.key), title: str(r.title), side: when(r.when),
        note: [str(r.facilitator), r.status === 'scheduled' ? '' : MEETING_STATUS_LABELS[r.status as keyof typeof MEETING_STATUS_LABELS]].filter(Boolean).join(' · '),
      }
    case 'schedule':
      return {
        id: `${str(r.name)}:${i}`, title: trData(str(r.name)), side: formatDay(str(r.finish_date)), sideClass: r.late ? DUE_TONE_CLASS.overdue : undefined,
        note: [r.is_critical ? tr('критический путь') : '', `${Math.round(num(r.percent_complete))}%`, trData(str(r.place)), str(r.contractor)].filter(Boolean).join(' · '),
      }
    case 'work_progress':
      return {
        id: `${str(r.name)}:${i}`, title: str(r.name), side: `${Math.round(num(r.percent))}%`, sideClass: r.late ? DUE_TONE_CLASS.overdue : undefined,
        note: [
          tr('{{done}} из {{plan}} {{unit}}', { done: num(r.done_qty).toLocaleString(currentLocale()), plan: num(r.planned_qty).toLocaleString(currentLocale()), unit: str(r.unit) }),
          trData(str(r.place)), str(r.contractor), r.late ? tr('срок {{date}}', { date: formatDay(str(r.planned_finish)) }) : '',
        ].filter(Boolean).join(' · '),
      }
    case 'purchase_requests':
      return {
        id: str(r.key), href: str(r.link), code: str(r.key), title: str(r.title),
        side: r.amount === null || r.amount === undefined ? '' : `${num(r.amount).toLocaleString(currentLocale())} ${str(r.currency)}`,
        note: [REQUEST_STATUSES[r.status as keyof typeof REQUEST_STATUSES], str(r.supplier), r.needed_by ? tr('нужно к {{date}}', { date: formatDay(str(r.needed_by)) }) : ''].filter(Boolean).join(' · '),
      }
    case 'inspections':
      return {
        id: str(r.key), href: str(r.link), code: str(r.key), title: str(r.title), side: formatDay(str(r.date)),
        note: [
          r.status === 'draft' ? REPORT_STATUSES.draft : INSPECTION_STATUSES[r.result as keyof typeof INSPECTION_STATUSES],
          trData(str(r.place)), str(r.contractor), num(r.open_remarks) > 0 ? tr('открытых замечаний: {{n}}', { n: num(r.open_remarks) }) : '',
        ].filter(Boolean).join(' · '),
      }
    case 'contractors':
      return {
        id: `${str(r.company)}:${i}`, title: str(r.company),
        side: num(r.overdue_tasks) > 0 ? tr('просрочено: {{n}}', { n: num(r.overdue_tasks) }) : '', sideClass: DUE_TONE_CLASS.overdue,
        note: [ORG_KIND_LABELS()[str(r.kind)] ?? '', tr('людей: {{n}}', { n: num(r.people_on_project) }), tr('открытых задач: {{n}}', { n: num(r.open_tasks) }), tr('работ: {{n}}', { n: num(r.active_work_items) })].filter(Boolean).join(' · '),
      }
  }
  return { id: String(i), title: str(r.title) || str(r.name) }
}

export const box = 'overflow-hidden rounded-lg border bg-card'

export function Head({ children, count }: { children: ReactNode; count?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b bg-muted/50 px-3 py-2">
      <h3 className="min-w-0 text-[0.8125rem] font-medium leading-snug">{children}</h3>
      {count && <span className="shrink-0 text-[0.8125rem] font-medium tabular-nums text-muted-foreground">{count}</span>}
    </div>
  )
}

function RowView({ row, onGo }: { row: Row; onGo: () => void }) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-3 text-sm leading-snug">
          {row.code && <span className="ident mr-1.5 text-xs text-muted-foreground">{row.code}</span>}
          {row.title}
        </span>
        {row.note && <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{row.note}</span>}
      </span>
      {row.side && <span className={cn('shrink-0 pt-px text-xs tabular-nums text-muted-foreground', row.sideClass)}>{row.side}</span>}
    </>
  )
  const cls = 'flex min-h-11 items-start gap-3 px-3 py-2'
  return (
    <li>
      {row.href ? (
        <DataLink href={row.href} onGo={onGo} className={cn(cls, 'outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring')}>
          {body}
        </DataLink>
      ) : (
        <div className={cls}>{body}</div>
      )}
    </li>
  )
}

const STEP = 10

/** Список: сначала 10 строк, остальные — по кнопке, без участия модели */
function ListCard({ card, onGo }: { card: Card; onGo: () => void }) {
  const [rows, setRows] = useState(() => list(card.data.items))
  const [visible, setVisible] = useState(STEP)
  const [loading, setLoading] = useState(false)
  const total = Math.max(num(card.data.total), rows.length)
  const shown = Math.min(visible, rows.length)
  const link = str(card.data.link)

  async function more() {
    const next = visible + STEP
    if (next > rows.length && rows.length < total) {
      setLoading(true)
      try {
        const extra = await moreRows(card.tool, card.args, rows.length)
        setRows((r) => [...r, ...extra])
      } catch {
        toast.error(tr('Не удалось загрузить продолжение списка. Попробуйте ещё раз.'))
        return
      } finally {
        setLoading(false)
      }
    }
    setVisible(next)
  }

  return (
    <section className={box}>
      <Head count={total === 0 ? undefined : shown < total ? tr('{{n}} из {{total}}', { n: shown, total }) : String(total)}>{headOf(card)}</Head>
      {total === 0 ? (
        <p className="px-3 py-3 text-sm text-muted-foreground">{tr('Ничего не найдено.')}</p>
      ) : (
        <ul className="divide-y">
          {rows.slice(0, shown).map((r, i) => (
            <RowView key={`${rowOf(card.tool, r, i).id}:${i}`} row={rowOf(card.tool, r, i)} onGo={onGo} />
          ))}
        </ul>
      )}
      {(shown < total || link) && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 border-t px-1.5 py-1">
          {shown < total ? (
            <Button type="button" size="sm" variant="ghost" disabled={loading} onClick={() => void more()}>
              {loading && <Loader2 className="animate-spin" />}
              {tr('Показать ещё {{n}}', { n: Math.min(STEP, total - shown) })}
            </Button>
          ) : (
            <span />
          )}
          {link && (
            <Button asChild size="sm" variant="ghost">
              <DataLink href={link} onGo={onGo}>
                {tr('Открыть раздел')}
                <ArrowRight />
              </DataLink>
            </Button>
          )}
        </div>
      )}
    </section>
  )
}

function Fact({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className="flex gap-3">
      <dt className="w-28 shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn('min-w-0 flex-1', className)}>{children}</dd>
    </div>
  )
}

function OpenLink({ href, onGo, children }: { href: string; onGo: () => void; children: ReactNode }) {
  return (
    <div className="flex justify-end border-t px-1.5 py-1">
      <Button asChild size="sm" variant="ghost">
        <DataLink href={href} onGo={onGo}>
          {children}
          <ArrowRight />
        </DataLink>
      </Button>
    </div>
  )
}

function TaskCard({ data, onGo }: { data: Json; onGo: () => void }) {
  const due = dueInfo({ due_date: str(data.due_date) || null, status_category: str(data.status_category) })
  const last = list(data.last_comments).at(-1)
  return (
    <section className={box}>
      <Head>
        <span className="ident mr-1.5 text-xs text-muted-foreground">{str(data.key)}</span>
        {str(data.title)}
      </Head>
      <dl className="flex flex-col gap-1.5 px-3 py-2.5 text-sm">
        <Fact label={tr('Статус')}>{trData(str(data.status))}</Fact>
        {str(data.blocked_comment) && <Fact label={tr('Причина')}>{str(data.blocked_comment)}</Fact>}
        <Fact label={tr('Исполнитель')}>{str(data.assignee) || tr('не назначен')}</Fact>
        <Fact label={tr('Срок')} className={DUE_TONE_CLASS[due.tone]}>{[due.date, due.hint].filter(Boolean).join(', ')}</Fact>
        {str(data.place) && <Fact label={tr('Место')}>{trData(str(data.place))}</Fact>}
        {last && <Fact label={tr('Комментарий')}><span className="line-clamp-4">{str(last.author)}: {str(last.text)}</span></Fact>}
      </dl>
      <OpenLink href={str(data.link)} onGo={onGo}>{tr('Открыть задачу')}</OpenLink>
    </section>
  )
}

function PlaceCard({ data, onGo }: { data: Json; onGo: () => void }) {
  const tasks = (data.open_tasks ?? {}) as Json
  const inspections = (data.inspections ?? {}) as Json
  const items = list(tasks.items)
  return (
    <section className={box}>
      <Head>{[...list(data.inside_of).map((p) => trData(str(p.name))), trData(str(data.place))].filter(Boolean).join(' · ')}</Head>
      <dl className="flex flex-col gap-1.5 px-3 py-2.5 text-sm">
        <Fact label={tr('Открытые задачи')}>
          {tasks.available ? (
            <>
              {num(tasks.open_total)}
              {num(tasks.overdue_total) > 0 && <span className="text-destructive"> · {tr('просрочено: {{n}}', { n: num(tasks.overdue_total) })}</span>}
            </>
          ) : (
            tr('нет доступа')
          )}
        </Fact>
        <Fact label={tr('Заметки')}>{num(data.open_field_notes)}</Fact>
        <Fact label={tr('Инспекции')}>{inspections.available ? num(inspections.total) : tr('нет доступа')}</Fact>
      </dl>
      {items.length > 0 && (
        <ul className="divide-y border-t">
          {items.map((t) => (
            <RowView key={str(t.key)} row={taskRow({ ...t, place: '' })} onGo={onGo} />
          ))}
        </ul>
      )}
      <OpenLink href={str(data.link)} onGo={onGo}>{tr('Открыть место')}</OpenLink>
    </section>
  )
}

function MeetingCard({ data, onGo }: { data: Json; onGo: () => void }) {
  const decisions = list(data.decisions)
  const actions = list(data.action_items)
  const agenda = list(data.agenda)
  return (
    <section className={box}>
      <Head>
        <span className="ident mr-1.5 text-xs text-muted-foreground">{str(data.key)}</span>
        {str(data.title)}
      </Head>
      <dl className="flex flex-col gap-1.5 px-3 py-2.5 text-sm">
        <Fact label={tr('Когда')}>{when(data.when)}</Fact>
        <Fact label={tr('Ведёт')}>{str(data.facilitator) || '—'}</Fact>
        <Fact label={tr('Статус')}>{MEETING_STATUS_LABELS[data.status as keyof typeof MEETING_STATUS_LABELS]}</Fact>
        {agenda.length > 0 && <Fact label={tr('Повестка')}><ul>{agenda.map((a, i) => <li key={i}>{str(a.item)}</li>)}</ul></Fact>}
        {decisions.length > 0 && <Fact label={tr('Решения')}><ul>{decisions.map((d, i) => <li key={i}>{str(d.decision)}</li>)}</ul></Fact>}
      </dl>
      {actions.length > 0 && (
        <ul className="divide-y border-t" aria-label={tr('Поручения')}>
          {actions.map((a) => (
            <RowView key={str(a.key)} row={taskRow(a)} onGo={onGo} />
          ))}
        </ul>
      )}
      <OpenLink href={str(data.link)} onGo={onGo}>{tr('Открыть совещание')}</OpenLink>
    </section>
  )
}

export function AnswerCard({ card, onGo }: { card: Card; onGo: () => void }) {
  if (card.tool === 'task') return <TaskCard data={card.data} onGo={onGo} />
  if (card.tool === 'place') return <PlaceCard data={card.data} onGo={onGo} />
  if (card.tool === 'meeting') return <MeetingCard data={card.data} onGo={onGo} />
  return <ListCard card={card} onGo={onGo} />
}
