import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Reply } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Block, Failed, Foot, Switch, Working } from '@/features/assistant/block'
import { AdviceParts } from '@/features/assistant/chat/advice-card'
import { Notes } from '@/features/assistant/chat/mail-cards'
import { addWords, wordsOf, type Advice, type Letter, type Stage, type Words } from '@/features/assistant/chat/store'
import { follow, fresh, KEEP } from '@/features/assistant/follow'
import { supabase } from '@/lib/supabase'
import { tr, trData } from '@/lib/tr'

/**
 * «Что мне делать?» в письме: совет, строка «Чем я занимаюсь», по которой он дан, и черновик ответа. Что ответить, выбирает человек,
 * модель только пишет это на языке письма; отправляет тоже человек — из обычного окна ответа.
 */

type Json = Record<string, unknown>
interface AdviceState { data: Json | null; advice: Advice | null; stage: Stage }
type AdviceEvent = ({ type: 'step' } & Stage) | { type: 'card'; data: Json } | { type: 'advice'; advice: Advice } | { type: 'answer' }
const adviceQuery = (letter: Letter) =>
  queryOptions<AdviceState>({
    ...KEEP,
    staleTime: (q) => fresh(!!q.state.data?.advice),
    queryKey: ['letter-ai', 'advice', letter.id],
    queryFn: ({ signal, client, queryKey }) =>
      follow<AdviceState, AdviceEvent>(
        { action: 'advise', id: letter.id, conversation_id: letter.conversation_id }, signal, client, queryKey,
        { data: null, advice: null, stage: { stage: 'read', tool: 'mail' } },
        (s, e) => (e.type === 'step' ? { ...s, stage: e } : e.type === 'card' ? { ...s, data: e.data } : e.type === 'advice' ? { ...s, advice: e.advice } : s),
        (s) => s.advice !== null,
      ),
  })

type Choice = 'yes' | 'no' | 'ask'
interface DraftState { parts: Record<number, string>; end: { lang: string; check: boolean } | null; stage: Stage }
type DraftEvent = ({ type: 'step' } & Stage) | Words | { type: 'drafted'; lang: string; check: boolean }
/** n — которая попытка: «Написать заново» не должно показать прежний текст */
const draftQuery = (letter: Letter, choice: Choice, note: string, n: number) =>
  queryOptions<DraftState>({
    ...KEEP,
    staleTime: (q) => fresh(!!q.state.data?.end),
    queryKey: ['letter-ai', 'draft', letter.id, choice, note, n],
    queryFn: ({ signal, client, queryKey }) =>
      follow<DraftState, DraftEvent>(
        { action: 'draft', id: letter.id, conversation_id: letter.conversation_id, choice, note }, signal, client, queryKey,
        { parts: {}, end: null, stage: { stage: 'write' } },
        (s, e) => (e.type === 'step' ? { ...s, stage: e } : e.type === 'words' || e.type === 'again' ? { ...s, parts: addWords(s.parts, e) } : e.type === 'drafted' ? { ...s, end: e } : s),
        (s) => s.end !== null,
      ),
  })

function DraftText({ letter, choice, note, n, onReply }: { letter: Letter; choice: Choice; note: string; n: number; onReply: (draft: string) => void }) {
  const { data, error, isFetching, refetch } = useQuery(draftQuery(letter, choice, note, n))
  const text = data ? wordsOf(data.parts) : ''
  return (
    <div className="border-t">
      {text && (
        <p className="whitespace-pre-wrap px-3 py-2.5 text-sm leading-relaxed" lang={data?.end?.lang}>
          {text}
        </p>
      )}
      {data?.end && <Notes list={[text.includes('[…]') ? tr('На месте […] впишите то, чего помощник не знает.') : '', data.end.check ? tr('Проверьте числа и даты: в письме их может не быть.') : ''].filter(Boolean)} />}
      {isFetching && !data?.end && <Working stage={{ stage: 'write' }} />}
      {error && !isFetching && <Failed error={error} onRetry={() => void refetch()} />}
      {data?.end && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pb-3">
          <Button type="button" size="sm" onClick={() => onReply(text)}>
            <Reply />
            {tr('Открыть в ответе')}
          </Button>
          <span className="text-xs text-muted-foreground">{tr('Там можно исправить. Отправите вы сами.')}</span>
        </div>
      )}
    </div>
  )
}

const LABELS: Record<Choice, string> = { yes: tr('Согласиться'), no: tr('Отказать'), ask: tr('Уточнить') }

function Draft({ letter, onReply }: { letter: Letter; onReply: (draft: string) => void }) {
  const [choice, setChoice] = useState<Choice | null>(null)
  const [note, setNote] = useState('')
  const [asked, setAsked] = useState<{ choice: Choice; note: string; n: number } | null>(null)
  const label = choice === 'ask' ? tr('О чём спросить?') : choice === 'no' ? tr('Причина (необязательно)') : tr('Что добавить (необязательно)')
  const text = note.trim()
  return (
    <>
      <div className="flex flex-col gap-2.5 border-t px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h4 className="text-sm font-medium">{tr('Написать ответ')}</h4>
          <Switch
            label={tr('Что ответить')}
            value={choice}
            onChange={(c) => {
              setChoice(c)
              setAsked(null)
            }}
            options={(['yes', 'no', 'ask'] as const).map((value) => ({ value, label: LABELS[value] }))}
          />
        </div>
        {choice && (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              setAsked({ choice, note: text, n: (asked?.n ?? 0) + 1 })
            }}
          >
            <label className="flex flex-col gap-1 text-[0.8125rem] font-medium">
              {label}
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} className="min-h-16 bg-background text-sm font-normal" />
            </label>
            <Button type="submit" size="sm" variant="outline" className="self-start" disabled={choice === 'ask' && !text}>
              {asked ? tr('Написать заново') : tr('Написать черновик')}
            </Button>
          </form>
        )}
      </div>
      {asked && <DraftText key={asked.n} letter={letter} {...asked} onReply={onReply} />}
    </>
  )
}

const aboutQuery = queryOptions({
  queryKey: ['assistant', 'about'],
  queryFn: async () => {
    const { data, error } = await supabase.from('assistant_about').select('about').maybeSingle()
    if (error) throw error
    return data?.about ?? ''
  },
})

/** По должности видно не всё: человек сам добавляет, что ему поручено */
function About({ position, onSaved }: { position: string | null; onSaved: () => void }) {
  const client = useQueryClient()
  const { data: about } = useQuery(aboutQuery)
  const [text, setText] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: async (value: string) => {
      const { error } = await supabase.rpc('assistant_about_save', { p_about: value })
      if (error) throw error
      return value
    },
    onSuccess: (value) => {
      client.setQueryData(aboutQuery.queryKey, value)
      // прежние советы даны по прежним словам
      client.removeQueries({ queryKey: ['letter-ai', 'advice'], type: 'inactive' })
      setText(null)
      onSaved()
    },
    onError: () => toast.error(tr('Не удалось сохранить. Попробуйте ещё раз.')),
  })
  if (about === undefined) return null
  if (text === null)
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-t py-1 pl-3 pr-1.5 text-[0.8125rem] leading-snug">
        <p className="min-w-0 py-1 text-muted-foreground">
          {tr('Совет по вашей должности: {{position}}.', { position: position ? trData(position) : tr('не указана') })} {about ? tr('Вы занимаетесь: {{about}}', { about }) : tr('Добавьте, чем занимаетесь, и советы станут точнее.')}
        </p>
        <Button type="button" size="sm" variant="ghost" onClick={() => setText(about)}>
          {about ? tr('Изменить') : tr('Чем я занимаюсь')}
        </Button>
      </div>
    )
  return (
    <form
      className="flex flex-col gap-2 border-t px-3 py-2.5"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(text.trim())
      }}
    >
      <label className="flex flex-col gap-1 text-[0.8125rem] font-medium">
        {tr('Чем я занимаюсь')}
        <Textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} maxLength={500} rows={2} placeholder={tr('Например: веду договоры с подрядчиками по фасаду, согласую счета')} className="min-h-16 bg-background text-sm font-normal" />
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          {tr('Сохранить')}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setText(null)}>
          {tr('Отмена')}
        </Button>
      </div>
    </form>
  )
}

export function AdviceBlock({ letter, onReply, onClose }: { letter: Letter; onReply?: (draft: string) => void; onClose: () => void }) {
  const { data, error, isFetching, refetch } = useQuery(adviceQuery(letter))
  const advice = data?.advice
  return (
    <Block title={tr('Что мне делать?')} onClose={onClose}>
      {advice && <AdviceParts advice={advice} onGo={() => {}} />}
      {advice && data?.data?.to_ai === true && <Notes list={[tr('В письме есть текст, обращённый к ИИ. Совет его не учитывает, прочитайте письмо сами.')]} />}
      {isFetching && <Working stage={advice ? { stage: 'read', tool: 'mail_advice' } : (data?.stage ?? { stage: 'read', tool: 'mail' })} />}
      {error && !isFetching && <Failed error={error} onRetry={() => void refetch()} />}
      {advice && onReply && !advice.own && advice.verdict !== 'skip' && <Draft letter={letter} onReply={onReply} />}
      {advice && !advice.own && <About position={advice.position} onSaved={() => void refetch()} />}
      {advice && (
        <Foot>
          <span className="py-1.5">{tr('Это совет, помощник может ошибиться. С письмом он ничего не делает.')}</span>
        </Foot>
      )}
    </Block>
  )
}
