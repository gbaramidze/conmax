import { queryOptions, useQuery } from '@tanstack/react-query'
import { Bot, ListChecks } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAssistantAvailable } from '@/features/assistant/chat/button'
import { BriefParts, briefNotes, Notes } from '@/features/assistant/chat/mail-cards'
import { setAssistantOpen, type Brief, type Letter, type Stage } from '@/features/assistant/chat/store'
import { AdviceBlock } from '@/features/assistant/advice'
import { Block, Failed, Foot, Switch, Working } from '@/features/assistant/block'
import { FreeWarning } from '@/features/assistant/chat/terms'
import { follow, fresh, KEEP } from '@/features/assistant/follow'
import { translatable, TranslateButton } from '@/features/assistant/translation'
import { tr } from '@/lib/tr'

/**
 * Помощник внутри письма: «Что мне делать?» (advice.tsx), «Кратко» (это письмо или вся переписка) и «Перевести» (translation.tsx: перевод на язык интерфейса встаёт на место текста).
 * Ответ показывается прямо в письме, над его текстом, и живёт в памяти вкладки: вернулись к письму — модель второй раз не читает. Закрыли блок или ушли — запрос останавливается.
 */

type Json = Record<string, unknown>

interface BriefState { data: Json | null; brief: Brief | null; done: boolean; stage: Stage }
type BriefEvent = ({ type: 'step' } & Stage) | { type: 'card'; data: Json } | { type: 'brief'; brief: Brief; done: boolean } | { type: 'answer' }
const briefQuery = (letter: Letter, whole: boolean) =>
  queryOptions<BriefState>({
    ...KEEP,
    staleTime: (q) => fresh(q.state.data?.done),
    queryKey: ['letter-ai', 'brief', letter.id, whole],
    queryFn: ({ signal, client, queryKey }) =>
      follow<BriefState, BriefEvent>(
        { action: 'brief', id: letter.id, conversation_id: letter.conversation_id, whole }, signal, client, queryKey,
        { data: null, brief: null, done: false, stage: { stage: 'read', tool: 'mail' } },
        (s, e) => (e.type === 'step' ? { ...s, stage: e } : e.type === 'card' ? { ...s, data: e.data } : e.type === 'brief' ? { ...s, brief: e.brief, done: e.done } : s),
        (s) => s.done,
      ),
  })

function BriefBlock({ letter, one, thread, onClose }: { letter: Letter; one: Letter; thread: number; onClose: () => void }) {
  const [whole, setWhole] = useState(thread > 1)
  const { data, error, isFetching, refetch } = useQuery(briefQuery(whole ? letter : one, whole))
  return (
    <Block
      title={tr('Кратко')}
      onClose={onClose}
      control={
        thread > 1 && (
          <Switch label={tr('Что пересказать')} value={whole} onChange={setWhole} options={[{ value: false, label: tr('Это письмо') }, { value: true, label: tr('Вся переписка ({{n}})', { n: thread }) }]} />
        )
      }
    >
      {data?.brief && <BriefParts brief={data.brief} done={data.done} wide />}
      {data?.done && data.data && <Notes list={briefNotes(data.data, data.brief ?? undefined)} />}
      {isFetching && !data?.done && <Working stage={data?.stage ?? { stage: 'read', tool: 'mail' }} />}
      {error && !isFetching && <Failed error={error} onRetry={() => void refetch()} />}
      {data?.done && (
        <Foot>
          <span>{tr('Помощник может ошибиться. Точные данные — в письме.')}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => setAssistantOpen(true)}>
            <Bot />
            {tr('Спросить о письме')}
          </Button>
        </Foot>
      )}
    </Block>
  )
}

/** Письмо узкое (телефон, колонка на компьютере) — кнопки стоят плитками в один ряд: значок над подписью. Не поместились (крупный шрифт) — переносятся */
const TILE = '@max-[25rem]:h-auto @max-[25rem]:min-h-14 @max-[25rem]:flex-1 @max-[25rem]:flex-col @max-[25rem]:gap-1 @max-[25rem]:px-1.5 @max-[25rem]:py-2 @max-[25rem]:text-xs'

/**
 * Кнопки «Что мне делать?», «Кратко» и «Перевести» с ответами под ними. thread — сколько писем в переписке (без него нет первых двух),
 * one — письмо для «Это письмо», onReply — открыть ответ с готовым черновиком, text — текст письма: «Перевести» есть, если он не на языке интерфейса.
 */
export function LetterTools({ letter, one = letter, thread, text, onReply }: { letter: Letter; one?: Letter; thread?: number; text?: string; onReply?: (draft: string) => void }) {
  const available = useAssistantAvailable()
  const [advice, setAdvice] = useState(false)
  const [brief, setBrief] = useState(false)
  const foreign = !!text && translatable(text)
  if (!available || (!thread && !foreign)) return null
  return (
    <div className="@container flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {!!thread && (
          <Button type="button" size="sm" variant="outline" className={TILE} aria-pressed={advice} onClick={() => setAdvice((v) => !v)} title={tr('Нужно ли что-то от вас и что ответить')}>
            <ListChecks />
            {tr('Что мне делать?')}
          </Button>
        )}
        {!!thread && (
          <Button type="button" size="sm" variant="outline" className={TILE} aria-pressed={brief} onClick={() => setBrief((v) => !v)} title={tr('Кратко: главное, что от вас нужно, сроки и суммы')}>
            <Bot />
            {tr('Кратко')}
          </Button>
        )}
        {foreign && <TranslateButton letter={letter} className={thread ? TILE : undefined} />}
      </div>
      {/* в переписке кнопки есть у каждого письма, предупреждение — одно, сверху */}
      {!!thread && <FreeWarning />}
      {advice && !!thread && <AdviceBlock letter={one} onReply={onReply} onClose={() => setAdvice(false)} />}
      {brief && !!thread && <BriefBlock letter={letter} one={one} thread={thread} onClose={() => setBrief(false)} />}
    </div>
  )
}
