import { queryOptions, useQuery } from '@tanstack/react-query'
import { Languages } from 'lucide-react'
import { useSyncExternalStore, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Failed, Foot, Working } from '@/features/assistant/block'
import { useAssistantAvailable } from '@/features/assistant/chat/button'
import { Notes, translationNotes } from '@/features/assistant/chat/mail-cards'
import { addWords, wordsOf, type Letter, type Stage, type Translated, type Words } from '@/features/assistant/chat/store'
import { ReadBy } from '@/features/assistant/chat/terms'
import { follow, fresh, KEEP, siteLanguage } from '@/features/assistant/follow'
import { TranslatedText, type Refs } from '@/features/assistant/translated-text'
import type { LanguageCode } from '@/lib/i18n'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

/**
 * Перевод письма на язык интерфейса встаёт на место его текста, «Оригинал» возвращает письмо. Кнопка, тема и текст письма стоят
 * в разных местах страницы, поэтому «что сейчас показано» хранится здесь, по номеру письма. Сам перевод — в кеше запросов: второй раз модель не спрашиваем.
 */

/** parts — с каких кусков переведено длинное письмо */
interface View { on: boolean; parts: number[] }
const OFF: View = { on: false, parts: [0] }
const views = new Map<string, View>()
const listeners = new Set<() => void>()
const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => void listeners.delete(f)
}
const setView = (id: string, patch: Partial<View>) => {
  views.set(id, { ...(views.get(id) ?? OFF), ...patch })
  for (const f of listeners) f()
}
const useView = (id: string) => useSyncExternalStore(subscribe, () => views.get(id) ?? OFF)

/** На каком языке письмо: каких букв больше; null — букв почти нет */
function letterLang(text: string): LanguageCode | null {
  const n: Record<LanguageCode, number> = { ka: text.match(/[ა-ჿ]/g)?.length ?? 0, ru: text.match(/[а-яё]/gi)?.length ?? 0, en: text.match(/[a-z]/gi)?.length ?? 0 }
  const top = (Object.keys(n) as LanguageCode[]).sort((a, b) => n[b] - n[a])[0]
  return n[top] < 3 ? null : top
}
/** Письмо на языке интерфейса или без слов: переводить нечего, кнопки нет */
export const translatable = (text: string): boolean => ![null, siteLanguage()].includes(letterLang(text))

interface TranslationState { subject: string; refs: Refs | null; parts: Record<number, string>; end: Translated | null; stage: Stage }
type TranslationEvent = ({ type: 'step' } & Stage) | { type: 'subject'; text: string } | ({ type: 'refs' } & Refs) | Words | ({ type: 'translated' } & Translated)
const START: TranslationState = { subject: '', refs: null, parts: {}, end: null, stage: { stage: 'read', tool: 'mail' } }
/** from — с какого куска: длинное письмо переводится частями */
const translationQuery = (letter: Letter, to: LanguageCode, from: number) =>
  queryOptions<TranslationState>({
    ...KEEP,
    staleTime: (q) => fresh(!!q.state.data?.end),
    queryKey: ['letter-ai', 'translation', letter.id, to, from],
    queryFn: ({ signal, client, queryKey }) =>
      follow<TranslationState, TranslationEvent>(
        { action: 'translate', id: letter.id, conversation_id: letter.conversation_id, to, from }, signal, client, queryKey, START,
        (s, e) => (e.type === 'step' ? { ...s, stage: e } : e.type === 'subject' ? { ...s, subject: e.text } : e.type === 'refs' ? { ...s, refs: e } : e.type === 'words' || e.type === 'again' ? { ...s, parts: addWords(s.parts, e) } : e.type === 'translated' ? { ...s, end: e } : s),
        (s) => s.end !== null,
      ),
  })

export function TranslateButton({ letter, className }: { letter: Letter; className?: string }) {
  const { on } = useView(letter.id)
  const toggle = () => {
    setView(letter.id, { on: !on })
    // текст письма бывает ниже экрана: под вложениями и ответами помощника
    if (!on) requestAnimationFrame(() => document.getElementById(`translation-${letter.id}`)?.scrollIntoView({ block: 'nearest' }))
  }
  return (
    <Button type="button" size="sm" variant="outline" className={className} onClick={toggle}>
      <Languages />
      {on ? tr('Оригинал') : tr('Перевести')}
    </Button>
  )
}

/** Тема письма: переведённая, пока показан перевод */
export function LetterSubject({ letter, children }: { letter: Letter; children: ReactNode }) {
  const { on } = useView(letter.id)
  const to = siteLanguage()
  const { data } = useQuery({ ...translationQuery(letter, to, 0), enabled: false })
  return on && data?.subject ? <span lang={to}>{data.subject}</span> : children
}

function Part({ letter, to, from, on, onMore }: { letter: Letter; to: LanguageCode; from: number; on: boolean; onMore: ((next: number) => void) | null }) {
  // «Оригинал» посреди перевода его не останавливает: запрос живёт, пока письмо открыто
  const { data, error, isFetching, refetch } = useQuery({ ...translationQuery(letter, to, from), enabled: on })
  const next = data?.end?.next
  const text = data ? wordsOf(data.parts) : ''
  return (
    <>
      {text && <TranslatedText messageId={letter.id} text={text} refs={data?.refs ?? null} lang={to} />}
      {data?.end && <Notes list={translationNotes(data.end)} />}
      {data?.end && from === 0 && next === null && !text && <p className="px-3 py-2.5 text-sm text-muted-foreground">{tr('В письме нет текста, который можно перевести.')}</p>}
      {isFetching && !data?.end && <Working stage={data?.stage ?? START.stage} />}
      {error && !isFetching && <Failed error={error} onRetry={() => void refetch()} />}
      {typeof next === 'number' && onMore && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-3 py-2.5 text-sm">
          <span>{tr('Переведена только часть письма.')}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => onMore(next)}>
            {tr('Перевести дальше')}
          </Button>
        </div>
      )}
    </>
  )
}

/**
 * Текст письма (children) или его перевод на том же месте. Оригинал виден, пока перевод не начался, и остаётся на странице спрятанным,
 * чтобы возвращаться сразу. text — его текст без разметки, rich — в нём есть картинки или ссылки: в перевод они попадают не всегда.
 */
export function LetterText({ letter, text, rich, className, children }: { letter: Letter; text: string; rich: boolean; className?: string; children: ReactNode }) {
  const available = useAssistantAvailable()
  const view = useView(letter.id)
  const to = siteLanguage()
  const on = view.on && available && translatable(text)
  const { data, isFetching } = useQuery({ ...translationQuery(letter, to, 0), enabled: false })
  const started = on && !!data && Object.keys(data.parts).length > 0
  const replaced = started && !(data.end && !wordsOf(data.parts))
  // открывали перевод хоть раз — он остаётся на странице спрятанным и допереводится
  const opened = on || !!data
  return (
    <>
      {available && opened && (
        <section id={`translation-${letter.id}`} hidden={!on} aria-label={tr('Перевод')} className={cn('scroll-my-4', replaced && 'overflow-hidden rounded-md border bg-card')}>
          {view.parts.map((from, i) => (
            <Part
              key={from}
              letter={letter}
              to={to}
              from={from}
              on={on}
              onMore={i === view.parts.length - 1 ? (next) => setView(letter.id, { parts: [...view.parts, next] }) : null}
            />
          ))}
          {replaced && (
            <Foot>
              <span className="py-1.5">
                {tr('Перевела модель, возможны ошибки.')} {data.refs ? data.refs.missed && tr('Часть картинок и ссылок — только в оригинале.') : rich && tr('Картинки и ссылки — в оригинале.')}
              </span>
            </Foot>
          )}
          <ReadBy className={cn('px-3 py-1.5', replaced && 'border-t')} />
        </section>
      )}
      <div hidden={replaced} className={cn(className, on && isFetching && 'opacity-60')}>
        {children}
      </div>
    </>
  )
}
