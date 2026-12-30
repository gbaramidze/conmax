import { Link } from '@tanstack/react-router'
import { ArrowRight, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { AdviceParts } from '@/features/assistant/chat/advice-card'
import { box, Head } from '@/features/assistant/chat/cards'
import { capital, Doubt, Part, PERIODS, received, Text } from '@/features/assistant/chat/parts'
import { useModel } from '@/features/assistant/chat/terms'
import { summarize, wordsOf, type Brief, type Card, type Letter, type Marked, type Source, type Translated, type Turn } from '@/features/assistant/chat/store'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

/**
 * Карточки писем. Отправитель, тема, даты и суммы — из самого письма; пояснения к ним написала модель, и что не сошлось с письмом,
 * помечено. Текст письма выводится только как текст: ссылки и адреса из него не нажимаются.
 */

type Json = Record<string, unknown>
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' ? v : 0)
const STEP = 10

export function LettersCard({ card, onGo }: { card: Card; onGo: () => void }) {
  const [visible, setVisible] = useState(STEP)
  const { args, data } = card
  const items = Array.isArray(data.items) ? (data.items as Json[]) : []
  const total = num(data.total)
  const shown = items.slice(0, visible)
  const query = str(args.query)
  const head = [args.unread ? tr('Непрочитанные письма') : tr('Письма'), PERIODS[str(args.period)], str(args.from), query && `«${query}»`].filter(Boolean).join(' · ')
  return (
    <section className={box}>
      <Head count={total === 0 ? undefined : data.more ? `${total}+` : shown.length < total ? tr('{{n}} из {{total}}', { n: shown.length, total }) : String(total)}>{head}</Head>
      {total === 0 ? (
        <p className="px-3 py-3 text-sm text-muted-foreground">{tr('Ничего не найдено.')}</p>
      ) : (
        <ul className="divide-y">
          {shown.map((m) => (
            <li key={str(m.id)}>
              <Link
                to="/mail"
                search={{ m: str(m.id) }}
                onClick={onGo}
                className="flex min-h-11 items-start gap-3 px-3 py-2 outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate text-sm leading-snug', !m.is_read && 'font-semibold')}>
                    {str(m.from)}
                    {!m.is_read && <span className="sr-only"> · {tr('не прочитано')}</span>}
                  </span>
                  <span className="line-clamp-2 text-[0.8125rem] leading-snug text-muted-foreground">{str(m.subject) || tr('(без темы)')}</span>
                  {str(m.why) && <span className="mt-0.5 block text-[0.8125rem] leading-snug">{capital(str(m.why))}</span>}
                </span>
                <span className="shrink-0 pt-px text-xs tabular-nums text-muted-foreground">{received(str(m.received_at))}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-t px-1.5 py-1">
        {shown.length < items.length ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => setVisible((v) => v + STEP)}>
            {tr('Показать ещё {{n}}', { n: Math.min(STEP, items.length - shown.length) })}
          </Button>
        ) : (
          <span />
        )}
        <Button asChild size="sm" variant="ghost">
          <Link to="/mail" search={args.unread ? { f: 'unread' } : query ? { q: query } : {}} onClick={onGo}>
            {tr('Открыть почту')}
            <ArrowRight />
          </Link>
        </Button>
      </div>
    </section>
  )
}

/** Дата или сумма; по нажатию — предложение письма, из которого она взята */
function Marks({ title, list }: { title: string; list: Marked[] }) {
  if (list.length === 0) return null
  return (
    <Part title={title}>
      <ul className="-mx-1.5 flex flex-col">
        {list.map((m) => (
          <li key={m.value}>
            <details className="group">
              <summary className="flex min-h-9 cursor-pointer list-none items-start gap-1.5 rounded-md px-1.5 py-1.5 text-sm leading-snug outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 flex-1">
                  <span className="font-medium tabular-nums">{m.value}</span>
                  {m.text && <span> — {m.text}</span>}
                  {!m.ok && <Doubt />}
                </span>
                <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
              </summary>
              <p className="px-1.5 pb-2 text-[0.8125rem] leading-snug text-muted-foreground">{tr('В тексте:')} «{m.quote}»</p>
            </details>
          </li>
        ))}
      </ul>
    </Part>
  )
}

/** Пересказ: главное, что нужно, даты, суммы. done = false — пока известна только суть */
export function BriefParts({ brief, done, wide = false }: { brief: Brief; done: boolean; wide?: boolean }) {
  return (
    <>
      {brief.main ? (
        <p className="px-3 py-2.5 text-sm leading-relaxed">
          <Text line={brief.main} />
        </p>
      ) : (
        done && <p className="px-3 py-2.5 text-sm text-muted-foreground">{tr('В письме нет текста, который можно пересказать.')}</p>
      )}
      {done && brief.points && brief.points.length > 0 && (
        <Part title={tr('Главное')}>
          <ul className="flex list-disc flex-col gap-1.5 pl-4 marker:text-muted-foreground">
            {brief.points.map((p, i) => (
              <li key={i} className="text-sm leading-snug">
                <Text line={p} />
              </li>
            ))}
          </ul>
        </Part>
      )}
      {done && brief.main && !brief.points && (
        <Part title={tr('Что нужно от вас')}>
          {brief.todo.length === 0 ? (
            <p className="text-sm leading-snug">{tr('Просьб к вам не нашлось.')}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {brief.todo.map((t, i) => (
                <li key={i} className="text-sm leading-snug">
                  <Text line={t} />
                  {t.by && <span className="block text-[0.8125rem] font-medium tabular-nums">{tr('срок: {{date}}', { date: t.by })}</span>}
                </li>
              ))}
            </ul>
          )}
        </Part>
      )}
      {done && (
        <div className={cn(wide && brief.dates.length > 0 && brief.sums.length > 0 && '@xl:grid @xl:grid-cols-2')}>
          <Marks title={tr('Даты')} list={brief.dates} />
          <Marks title={tr('Суммы')} list={brief.sums} />
        </div>
      )}
    </>
  )
}

/** Чего в пересказе нет: обращения к ИИ, хвост длинного письма, вложения */
export function briefNotes(data: Json, brief: Brief | undefined): string[] {
  const files = Array.isArray(data.files) ? data.files.map((f) => str(f) || str((f as Json).name)) : []
  return [
    data.to_ai && TO_AI,
    data.cut && (num(data.letters) > 1 ? tr('Переписка длинная: пересказаны только последние письма.') : tr('Письмо длинное: пересказано только его начало.')),
    brief && brief.more > 0 && tr('Дат и сумм в письме больше: здесь первые, ещё {{n}} смотрите в письме.', { n: brief.more }),
    files.length > 0 && tr('Вложения сюда не вошли: {{files}}. Спросите о них отдельно.', { files: files.join(', ') }),
  ].filter((n): n is string => typeof n === 'string')
}
const TO_AI = tr('В письме есть текст, обращённый к ИИ. В пересказ он не вошёл, прочитайте письмо сами.')

/** Что человеку сверить в переводе */
export function translationNotes(t: Translated): string[] {
  return [
    t.check.length > 0 && tr('Проверьте по письму числа: {{numbers}}.', { numbers: t.check.join('; ') }),
    t.untranslated && tr('Часть текста не перевелась. Прочитайте это место в письме.'),
    t.to_ai && tr('В письме есть текст, обращённый к ИИ. В перевод он не вошёл, прочитайте письмо сами.'),
  ].filter((n): n is string => typeof n === 'string')
}

export function Notes({ list }: { list: string[] }) {
  if (list.length === 0) return null
  return (
    <ul className="flex flex-col gap-1 border-t px-3 py-2.5 text-[0.8125rem] leading-snug text-muted-foreground">
      {list.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  )
}

export function LetterCard({ card, turn, busy, onGo }: { card: Card; turn: Turn; busy: boolean; onGo: () => void }) {
  const { data } = card
  const { brief, translation, translated, advice } = turn
  const done = turn.answer !== undefined
  const letter: Letter = { id: str(data.id), conversation_id: str(data.conversation_id) || null, from: str(data.from), subject: str(data.subject) }
  const thread = num(data.thread)
  const whole = num(data.letters) > 1
  const notes = translated ? translationNotes(translated) : translation !== undefined ? [] : advice || card.args.advice ? (data.to_ai ? [TO_AI] : []) : briefNotes(data, done ? brief : undefined)
  return (
    <section className={box}>
      <Head>
        {letter.subject || tr('(без темы)')}
        <span className="block text-xs font-normal text-muted-foreground">
          {[letter.from, received(str(data.received_at)), whole ? tr('писем в переписке: {{n}}', { n: num(data.letters) }) : ''].filter(Boolean).join(' · ')}
        </span>
      </Head>
      {brief && <BriefParts brief={brief} done={done} />}
      {advice && <AdviceParts advice={advice} onGo={onGo} />}
      {translation !== undefined && <p className="whitespace-pre-wrap px-3 py-2.5 text-sm leading-relaxed">{wordsOf(translation)}</p>}
      <Notes list={notes} />
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-t px-1.5 py-1">
        {!brief || (thread > 1 && done) ? (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void summarize(letter, !(brief && whole))}>
            {!brief ? tr('Пересказать кратко') : whole ? tr('Только последнее письмо') : tr('Вся переписка')}
          </Button>
        ) : (
          <span />
        )}
        <Button asChild size="sm" variant="ghost">
          <Link to="/mail" search={{ m: letter.id }} onClick={onGo}>
            {tr('Открыть письмо')}
            <ArrowRight />
          </Link>
        </Button>
      </div>
    </section>
  )
}

/** Вложение, о котором спросили в разговоре; пересказ длинного файла по частям — в самом письме */
const FILE_STATES: Record<string, string> = {
  large: tr('Файл слишком большой: помощник читает файлы до 15 МБ.'),
  broken: tr('Файл не открылся: он повреждён или защищён паролем.'),
}
/** Почему файл не прочитан; pictures — модель читает сканы и фото. Нет текста — прочитан */
export function fileProblem(state: unknown, pictures = false): string | undefined {
  if (state === 'scan') return pictures ? tr('Скан прочитать не удалось: он слишком длинный или неразборчивый. Откройте файл сами.') : tr('В файле нет текста: похоже, это скан. Сканы помощник не читает, откройте файл сами.')
  if (state === 'other') return pictures ? tr('Такие файлы помощник не читает. Он понимает PDF, Word, Excel, сканы и фото.') : tr('Такие файлы помощник не читает. Он понимает PDF с текстом, Word и Excel.')
  return FILE_STATES[str(state)]
}
/** Что знать о прочитанном файле: только начало, текст с картинки */
export function fileNotes(data: Record<string, unknown>): string[] {
  if (data.seen !== true) return data.cut === true ? [tr('Файл очень большой: помощник читает только его начало.')] : []
  return [
    ...(data.cut === true ? [tr('Прочитаны первые 15 страниц из {{n}}.', { n: Number(data.pages) })] : []),
    tr('Текст прочитан с картинки: цифры и даты сверьте с оригиналом.'),
  ]
}

export function FileCard({ card, turn, onGo }: { card: Card; turn: Turn; onGo: () => void }) {
  const { data } = card
  const state = fileProblem(data.state, useModel()?.pictures)
  const long = turn.portion && turn.portion.parts > 1
  return (
    <section className={box}>
      <Head>
        {str(data.name)}
        <span className="block text-xs font-normal text-muted-foreground">{[str(data.from), str(data.subject)].filter(Boolean).join(' · ')}</span>
      </Head>
      {state && <p className="px-3 py-2.5 text-sm leading-relaxed">{state}</p>}
      {turn.brief && <BriefParts brief={turn.brief} done={turn.answer !== undefined} />}
      <Notes list={[...fileNotes(data), ...(long ? [tr('Файл длинный: пересказана только первая часть. Остальное — по кнопке «Кратко» у вложения в письме.')] : [])]} />
      <div className="flex justify-end border-t px-1.5 py-1">
        <Button asChild size="sm" variant="ghost">
          <Link to="/mail" search={{ m: str(data.id) }} onClick={onGo}>
            {tr('Открыть письмо')}
            <ArrowRight />
          </Link>
        </Button>
      </div>
    </section>
  )
}

/** Слова письма, файла или документа, из которых взят ответ */
export function QuoteLine({ quote, source }: { quote: string; source?: Source | null }) {
  const where = source ? [source.name, source.page && tr('стр. {{n}}', { n: source.page })].filter(Boolean).join(', ') : ''
  return (
    <p className="text-[0.8125rem] leading-snug text-muted-foreground">
      {where ? `${where}:` : tr('В письме:')} «{quote}»
    </p>
  )
}

/** То же под ответом в разговоре */
export function Quote({ turn }: { turn: Turn }) {
  if (!turn.quote && !turn.check) return null
  return (
    <>
      {turn.quote && <QuoteLine quote={turn.quote} source={turn.source} />}
      {turn.check && <Doubt />}
    </>
  )
}
