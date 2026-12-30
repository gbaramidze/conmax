import { queryOptions, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Block, Failed, Foot, Working } from '@/features/assistant/block'
import { BriefParts, fileNotes, fileProblem, Notes, QuoteLine } from '@/features/assistant/chat/mail-cards'
import { Doubt } from '@/features/assistant/chat/parts'
import type { Brief, Portion, Source, Stage } from '@/features/assistant/chat/store'
import { useModel } from '@/features/assistant/chat/terms'
import { follow, fresh, KEEP } from '@/features/assistant/follow'
import { tr } from '@/lib/tr'

/** Вложение письма: «Кратко» по частям и вопросы о нём. Файл читает функция assistant (files.ts), в CONMAX он не сохраняется. */

type Json = Record<string, unknown>
const READABLE = /\.(?:pdf|docx|xlsx|xlsm|txt|csv|md|html?|json|xml)$/i
const PICTURE = /\.(?:jpe?g|png|webp|hei[cf])$/i
/** Есть ли смысл предлагать «Кратко»: чертежи и архивы помощник не читает, фото и сканы — только с моделью Google (pictures) */
export const readableFile = (name: string, pictures = false) => READABLE.test(name) || (pictures && PICTURE.test(name))

interface FileState { data: Json | null; brief: Brief | null; portion: Portion | null; answer: { text: string; quote?: string | null; check?: boolean; source?: Source | null } | null; stage: Stage }
type FileEvent =
  | ({ type: 'step' } & Stage)
  | { type: 'card'; data: Json }
  | { type: 'brief'; brief: Brief; done: boolean }
  | ({ type: 'portion' } & Portion)
  | { type: 'answer'; text: string; quote?: string | null; check?: boolean; source?: Source | null }
const fileQuery = (letter: string, file: string, question: string, from: number) =>
  queryOptions<FileState>({
    ...KEEP,
    staleTime: (q) => fresh(!!q.state.data?.answer),
    queryKey: ['letter-ai', 'file', letter, file, question, from],
    queryFn: ({ signal, client, queryKey }) =>
      follow<FileState, FileEvent>(
        { action: 'file', id: letter, attachment: file, question, from }, signal, client, queryKey,
        { data: null, brief: null, portion: null, answer: null, stage: { stage: 'read', tool: 'file' } },
        (s, e) => (e.type === 'step' ? { ...s, stage: e } : e.type === 'card' ? { ...s, data: e.data } : e.type === 'brief' ? { ...s, brief: e.brief } : e.type === 'portion' ? { ...s, portion: e } : e.type === 'answer' ? { ...s, answer: e } : s),
        (s) => s.answer !== null,
      ),
  })

function PartView({ letter, file, from, onMore }: { letter: string; file: string; from: number; onMore: ((next: number) => void) | null }) {
  const { data, error, isFetching, refetch } = useQuery(fileQuery(letter, file, '', from))
  const problem = fileProblem(data?.data?.state, useModel()?.pictures)
  const { portion } = data ?? {}
  return (
    <div className={from > 0 ? 'border-t' : undefined}>
      {problem && <p className="px-3 py-2.5 text-sm leading-relaxed">{problem}</p>}
      {portion && portion.parts > 1 && <p className="px-3 pt-2.5 text-xs font-medium text-muted-foreground">{tr('Часть {{n}} из {{total}}', { n: portion.part + 1, total: portion.parts })}</p>}
      {data?.brief && <BriefParts brief={data.brief} done={!!data.answer} wide />}
      {data?.answer && from === 0 && data.data && <Notes list={fileNotes(data.data)} />}
      {isFetching && !data?.answer && <Working stage={data?.stage ?? { stage: 'read', tool: 'file' }} />}
      {error && !isFetching && <Failed error={error} onRetry={() => void refetch()} />}
      {onMore && data?.answer && portion && portion.part + 1 < portion.parts && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-3 py-2.5 text-sm">
          <span>{tr('Файл длинный, это только часть.')}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => onMore(portion.part + 1)}>
            {tr('Читать дальше')}
          </Button>
        </div>
      )}
    </div>
  )
}

function AnswerView({ letter, file, question }: { letter: string; file: string; question: string }) {
  const { data, error, isFetching, refetch } = useQuery(fileQuery(letter, file, question, 0))
  const { answer } = data ?? {}
  return (
    <div className="flex flex-col gap-1 border-t px-3 py-2.5">
      <p className="text-[0.8125rem] font-medium text-muted-foreground">{question}</p>
      {answer && <p className="text-sm leading-relaxed">{answer.text}</p>}
      {answer?.quote && <QuoteLine quote={answer.quote} source={answer.source} />}
      {answer?.check && <Doubt />}
      {isFetching && !answer && <div className="-mx-3"><Working stage={data?.stage ?? { stage: 'read', tool: 'file' }} /></div>}
      {error && !isFetching && <div className="-mx-3"><Failed error={error} onRetry={() => void refetch()} /></div>}
    </div>
  )
}

export function FileBlock({ letter, file, onClose }: { letter: string; file: { id: string; name: string }; onClose: () => void }) {
  const [parts, setParts] = useState([0])
  const [questions, setQuestions] = useState<string[]>([])
  const [text, setText] = useState('')
  const { data } = useQuery({ ...fileQuery(letter, file.id, '', 0), enabled: false })
  const readable = data?.data?.state === 'ok'
  return (
    <Block title={file.name} onClose={onClose}>
      {parts.map((from, i) => (
        <PartView key={from} letter={letter} file={file.id} from={from} onMore={i === parts.length - 1 ? (next) => setParts((p) => [...p, next]) : null} />
      ))}
      {questions.map((q) => (
        <AnswerView key={q} letter={letter} file={file.id} question={q} />
      ))}
      {readable && data?.answer && (
        <>
          <form
            className="flex flex-wrap items-end gap-2 border-t px-3 py-2.5"
            onSubmit={(e) => {
              e.preventDefault()
              const q = text.trim()
              if (!q) return
              setQuestions((list) => [...list.filter((x) => x !== q), q])
              setText('')
            }}
          >
            <label className="flex min-w-0 flex-1 basis-60 flex-col gap-1 text-[0.8125rem] font-medium">
              {tr('Спросить о файле')}
              <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder={tr('Например: какой срок оплаты?')} className="bg-background font-normal" />
            </label>
            <Button type="submit" variant="outline" disabled={!text.trim()}>
              {tr('Спросить')}
            </Button>
          </form>
          <Foot>
            <span className="py-1.5">{tr('Помощник может ошибиться. Точные данные — в файле.')}</span>
          </Foot>
        </>
      )}
    </Block>
  )
}
