import { Link } from '@tanstack/react-router'
import { ArrowRight } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { box, DataLink, Head } from '@/features/assistant/chat/cards'
import { capital, Part, PERIODS, received, Text } from '@/features/assistant/chat/parts'
import type { Advice, Card, Sorted } from '@/features/assistant/chat/store'
import { DUE_TONE_CLASS, dueInfo } from '@/features/tasks/format'
import { tr, trData } from '@/lib/tr'
import { cn } from '@/lib/utils'

/** Совет по письму и разбор почты. Что посоветовать, решает код функции по адресам, обращению и должности; здесь — слова к этому. */

const VERDICTS: Record<string, string> = {
  act: tr('Нужно ваше действие'),
  know: tr('К сведению'),
  other: tr('Похоже, это не вам'),
  skip: tr('Можно пропустить'),
}
/** Кто обычно этим занимается */
const OWNERS: Record<string, string> = {
  money: tr('бухгалтерия'),
  contract: tr('договорной отдел'),
  purchase: tr('отдел закупок'),
  delivery: tr('снабжение'),
  design: tr('проектировщики'),
  documents: tr('ПТО'),
  works: tr('прораб'),
  safety: tr('охрана труда'),
  security: tr('охрана объекта'),
  staff: tr('отдел кадров'),
  office: tr('офис'),
}

export function reasonText({ reason, topic }: { reason: string | null; topic: string | null }): string {
  switch (reason) {
    case 'named':
      return tr('К вам обращаются по имени.')
    case 'mine':
      return tr('Тема письма относится к вашей работе.')
    case 'everyone':
      return tr('Просьба касается всех, кому пришло письмо.')
    case 'personal':
      return tr('Письмо пришло лично вам. Чья это работа, по должности не видно.')
    case 'named_other':
      return tr('Просят другого человека, обращаясь по имени.')
    case 'topic_other':
      return OWNERS[topic ?? ''] ? tr('Обычно этим занимаются: {{who}}.', { who: OWNERS[topic ?? ''] }) : tr('Тема не относится к вашей работе.')
    case 'copy':
      return tr('Вы в копии, просят других.')
    case 'info':
      return tr('В письме ничего не просят.')
    case 'ad':
      return tr('Это рассылка или реклама.')
    case 'thanks':
      return tr('Это благодарность или подтверждение.')
    case 'auto':
      return tr('Это автоматическое уведомление.')
  }
  return ''
}

export function AdviceParts({ advice, onGo }: { advice: Advice; onGo: () => void }) {
  const head = advice.own ? tr('Это ваше письмо') : advice.answered ? tr('Вы уже ответили') : VERDICTS[advice.verdict]
  const why = advice.own ? tr('Делать ничего не нужно, если вы не ждёте ответа.') : advice.answered ? '' : reasonText(advice)
  return (
    <>
      <div className="flex flex-col gap-1 px-3 py-2.5">
        <p className={cn('text-base leading-snug', advice.verdict === 'act' && !advice.answered && !advice.own ? 'font-semibold' : 'font-medium')}>{head}</p>
        {why && <p className="text-sm leading-snug text-muted-foreground">{why}</p>}
        {advice.gist && (
          <p className="text-sm leading-relaxed">
            <Text line={advice.gist} />
          </p>
        )}
      </div>
      {advice.todo.length > 0 && (
        <Part title={advice.verdict === 'act' ? tr('Что сделать') : tr('Что просят в письме')}>
          <ul className="flex flex-col gap-1.5">
            {advice.todo.map((t, i) => (
              <li key={i} className="text-sm leading-snug">
                <Text line={t} />
                {t.by && <span className="block text-[0.8125rem] font-medium tabular-nums">{tr('срок: {{date}}', { date: t.by })}</span>}
              </li>
            ))}
          </ul>
        </Part>
      )}
      {advice.related.length > 0 && (
        <Part title={tr('Возможно, об этом же в CONMAX')}>
          <ul className="-mx-1.5 flex flex-col">
            {advice.related.map((r) => {
              const due = dueInfo({ due_date: r.due, status_category: r.kind === 'task' ? (r.status ?? '') : 'done' })
              return (
                <li key={r.link}>
                  <DataLink href={r.link} onGo={onGo} className="flex min-h-9 items-start gap-2 rounded-md px-1.5 py-1.5 text-sm leading-snug outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="min-w-0 flex-1">
                      {r.key && <span className="ident mr-1.5 text-xs text-muted-foreground">{r.key}</span>}
                      {r.title}
                      {r.place && <span className="block text-[0.8125rem] text-muted-foreground">{trData(r.place)}</span>}
                    </span>
                    {r.due && <span className={cn('shrink-0 text-[0.8125rem] tabular-nums', DUE_TONE_CLASS[due.tone])}>{due.date}</span>}
                  </DataLink>
                </li>
              )
            })}
          </ul>
        </Part>
      )}
    </>
  )
}

/** Порядок групп: сначала то, что ждёт человека, в конце — рассылки */
const GROUPS: { title: string; has: (m: Sorted, done: boolean) => boolean }[] = [
  { title: tr('Нужно ваше действие'), has: (m) => m.verdict === 'act' },
  { title: tr('Ещё не разобраны'), has: (m) => m.verdict === null },
  { title: tr('К сведению'), has: (m) => m.verdict === 'know' },
  { title: tr('Похоже, не вам'), has: (m) => m.verdict === 'other' },
  { title: tr('Вы уже ответили'), has: (m) => m.verdict === 'answered' },
  { title: tr('Можно пропустить'), has: (m) => m.verdict === 'skip' },
]

function SortedRow({ m, onGo }: { m: Sorted; onGo: () => void }) {
  const text = m.verdict === 'act' || m.verdict === 'other' ? (m.what ?? m.gist) : m.gist
  return (
    <li>
      <Link
        to="/mail"
        search={{ m: m.id }}
        onClick={onGo}
        className="flex min-h-11 items-start gap-3 px-3 py-2 outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1">
          <span className={cn('block text-sm leading-snug', !m.is_read && 'font-semibold')}>
            {m.from}
            {!m.is_read && <span className="sr-only"> · {tr('не прочитано')}</span>}
          </span>
          <span className="line-clamp-2 text-[0.8125rem] leading-snug text-muted-foreground">{m.subject || tr('(без темы)')}</span>
          {text && <span className="mt-0.5 block text-[0.8125rem] leading-snug">{capital(text)}</span>}
          {m.by && <span className="block text-[0.8125rem] font-medium tabular-nums">{tr('срок: {{date}}', { date: m.by })}</span>}
          {m.verdict === 'other' && <span className="block text-[0.8125rem] leading-snug text-muted-foreground">{reasonText(m)}</span>}
        </span>
        <span className="shrink-0 pt-px text-xs tabular-nums text-muted-foreground">{received(m.received_at)}</span>
      </Link>
    </li>
  )
}

/** «Разбери почту»: письма по группам, пополняется после каждого прочитанного */
export function TriageCard({ card, onGo }: { card: Card; onGo: () => void }) {
  const [all, setAll] = useState(false)
  const items = Array.isArray(card.data.items) ? (card.data.items as Sorted[]) : []
  const done = card.data.done === true
  const groups = GROUPS.map((g) => ({ title: g.title, list: items.filter((m) => g.has(m, done)) })).filter((g) => g.list.length > 0)
  const rest = groups.at(-1)?.title === GROUPS[5].title ? groups.at(-1)! : null
  const shown = all || !rest || groups.length === 1 ? groups : groups.slice(0, -1)
  return (
    <section className={box}>
      <Head count={items.length ? `${items.length}${card.data.more ? '+' : ''}` : undefined}>{[tr('Разбор почты'), PERIODS[String(card.args.period)]].filter(Boolean).join(' · ')}</Head>
      {items.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">{tr('Писем нет.')}</p>}
      {shown.map((g) => (
        <div key={g.title} className="border-b last:border-b-0">
          <h4 className="flex justify-between gap-3 px-3 pt-2.5 text-xs font-medium text-muted-foreground">
            {g.title}
            <span className="tabular-nums">{g.list.length}</span>
          </h4>
          <ul className="divide-y">
            {g.list.map((m) => (
              <SortedRow key={m.id} m={m} onGo={onGo} />
            ))}
          </ul>
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-t px-1.5 py-1">
        {rest && shown.length < groups.length ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => setAll(true)}>
            {tr('Можно пропустить: {{n}}', { n: rest.list.length })}
          </Button>
        ) : (
          <span />
        )}
        <Button asChild size="sm" variant="ghost">
          <Link to="/mail" search={{}} onClick={onGo}>
            {tr('Открыть почту')}
            <ArrowRight />
          </Link>
        </Button>
      </div>
    </section>
  )
}
