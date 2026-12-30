import { ArrowRight } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { box, DataLink, Head } from '@/features/assistant/chat/cards'
import { BriefParts } from '@/features/assistant/chat/mail-cards'
import { ask, type Card, type Turn } from '@/features/assistant/chat/store'
import { tr } from '@/lib/tr'

/** Документы проекта и вложения писем в разговоре. Названия, ссылки и отрывки — из самих документов, пересказ написала модель. */

type Json = Record<string, unknown>
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const STEP = 5
const revision = (d: Json) => (str(d.revision) ? tr('ред. {{n}}', { n: str(d.revision) }) : '')

export function DocumentsCard({ card, onGo }: { card: Card; onGo: () => void }) {
  const [visible, setVisible] = useState(STEP)
  const items = Array.isArray(card.data.items) ? (card.data.items as Json[]) : []
  const query = str(card.args.query)
  return (
    <section className={box}>
      <Head count={items.length ? String(card.data.total) : undefined}>{[tr('Документы проекта'), query && `«${query}»`].filter(Boolean).join(' · ')}</Head>
      {items.length === 0 ? (
        <p className="px-3 py-3 text-sm text-muted-foreground">{tr('Ничего не найдено.')}</p>
      ) : (
        <ul className="divide-y">
          {items.slice(0, visible).map((d) => (
            <li key={str(d.link)}>
              <DataLink href={str(d.link)} onGo={onGo} className="flex min-h-11 flex-col gap-0.5 px-3 py-2 outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <span className="text-sm font-medium leading-snug">{str(d.document)}</span>
                {(str(d.code) || revision(d)) && <span className="text-xs text-muted-foreground">{[str(d.code), revision(d)].filter(Boolean).join(' · ')}</span>}
                {str(d.excerpt) && <span className="line-clamp-3 text-[0.8125rem] leading-snug text-muted-foreground">{str(d.excerpt)}</span>}
              </DataLink>
            </li>
          ))}
        </ul>
      )}
      {visible < items.length && (
        <div className="border-t px-1.5 py-1">
          <Button type="button" size="sm" variant="ghost" onClick={() => setVisible((v) => v + STEP)}>
            {tr('Показать ещё {{n}}', { n: Math.min(STEP, items.length - visible) })}
          </Button>
        </div>
      )}
    </section>
  )
}

/** Один документ: пересказ по частям и ссылка на него */
export function DocumentCard({ card, turn, busy, onGo }: { card: Card; turn: Turn; busy: boolean; onGo: () => void }) {
  const { data } = card
  const { brief, portion } = turn
  const more = portion && portion.part + 1 < portion.parts
  return (
    <section className={box}>
      <Head>
        {str(data.document)}
        <span className="block text-xs font-normal text-muted-foreground">
          {[str(data.code), revision(data), portion && portion.parts > 1 ? tr('Часть {{n}} из {{total}}', { n: portion.part + 1, total: portion.parts }) : ''].filter(Boolean).join(' · ')}
        </span>
      </Head>
      {brief && <BriefParts brief={brief} done={turn.answer !== undefined} />}
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-t px-1.5 py-1">
        {more ? (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void ask(turn.question, turn.project, { label: tr('Читать дальше'), document: { id: str(data.id), from: portion.part + 1 } })}>
            {tr('Читать дальше')}
          </Button>
        ) : (
          <span />
        )}
        <Button asChild size="sm" variant="ghost">
          <DataLink href={str(data.link)} onGo={onGo}>
            {tr('Открыть документ')}
            <ArrowRight />
          </DataLink>
        </Button>
      </div>
    </section>
  )
}
