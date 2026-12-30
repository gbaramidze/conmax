import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams, useRouterState } from '@tanstack/react-router'
import { ArrowUp, Bot, Loader2, RotateCcw, Square, SquarePen, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { assistantWarmQuery } from '@/features/assistant/chat/api'
import { AnswerCard } from '@/features/assistant/chat/cards'
import { TriageCard } from '@/features/assistant/chat/advice-card'
import { DocumentCard, DocumentsCard } from '@/features/assistant/chat/doc-cards'
import { FileCard, LetterCard, LettersCard, Quote } from '@/features/assistant/chat/mail-cards'
import {
  ask, newConversation, retry, setAssistantOpen, stopAssistant, summarize, useAssistant, type Letter, type Turn,
} from '@/features/assistant/chat/store'
import { FreeWarning, useModel } from '@/features/assistant/chat/terms'
import { ERRORS, stageText } from '@/features/assistant/chat/texts'
import { findListItem, mailAccountQuery, mailMessageQuery } from '@/features/mail/api'
import { myTenantPermissionsQuery } from '@/features/people/org-api'
import { useProjectModules } from '@/features/projects/modules'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

/** На телефоне клавиатура перекрывает страницу: высоту берём из видимой области, чтобы поле ввода осталось над ней */
function useVisibleHeight(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const vv = window.visualViewport
    const el = ref.current
    if (!vv || !el) return
    const apply = () => {
      el.style.setProperty('--vv-height', `${vv.height}px`)
      el.style.setProperty('--vv-top', `${vv.offsetTop}px`)
    }
    apply()
    vv.addEventListener('resize', apply)
    vv.addEventListener('scroll', apply)
    return () => {
      vv.removeEventListener('resize', apply)
      vv.removeEventListener('scroll', apply)
    }
  }, [ref])
}

/** Больше 12 секунд без ответа — почти всегда загрузка модели в память */
function Waiting({ turn, loading }: { turn: Turn; loading: boolean }) {
  const [slow, setSlow] = useState(false)
  const thinking = turn.step?.stage === 'think'
  useEffect(() => {
    if (!thinking) return
    const timer = setTimeout(() => setSlow(true), Math.max(0, 12_000 - (Date.now() - turn.startedAt)))
    return () => clearTimeout(timer)
  }, [thinking, turn.startedAt])
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
      <span>
        {turn.step && stageText(turn.step)}
        {thinking && (slow || loading) && <span className="block">{tr('Модель загружается, первый ответ может занять до двух минут.')}</span>}
      </span>
    </p>
  )
}

function TurnView({ turn, busy, loading, onGo }: { turn: Turn; busy: boolean; loading: boolean; onGo: () => void }) {
  const again = turn.error === 'offline' || turn.error === 'busy' || turn.error === 'failed' || turn.error === 'timeout' || turn.error === 'mail_failed'
  return (
    <article className="flex flex-col gap-3">
      <p className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-muted px-3 py-2 text-sm">{turn.label ?? turn.question}</p>

      <div aria-live="polite" className="flex flex-col gap-1">
        {turn.status === 'running' && turn.answer === undefined && <Waiting turn={turn} loading={loading} />}
        {typeof turn.answer === 'string' && turn.answer !== '' && (
          <>
            <p className="whitespace-pre-wrap text-sm leading-relaxed">{turn.answer}</p>
            <Quote turn={turn} />
            {!turn.grounded && <p className="text-xs text-muted-foreground">{tr('Ответ без обращения к данным CONMAX.')}</p>}
          </>
        )}
        {turn.answer === null && (
          <p className="text-sm leading-relaxed">
            {turn.cards.length > 0 ? tr('Вот что нашлось в CONMAX.') : tr('Не получилось дать надёжный ответ. Спросите иначе: назовите задачу, человека или место.')}
          </p>
        )}
        {turn.status === 'stopped' && <p className="text-sm text-muted-foreground">{tr('Остановлено.')}</p>}
        {turn.error && <p role="alert" className="text-sm leading-relaxed">{ERRORS[turn.error]}</p>}
        {(turn.error === 'mail_none' || turn.error === 'mail_reconnect') && (
          <Button asChild variant="outline" size="sm" className="self-start">
            <Link to="/mail" onClick={onGo}>
              {tr('Открыть почту')}
            </Link>
          </Button>
        )}
      </div>

      {turn.cards.map((card, i) =>
        card.tool === 'mails' ? (
          <LettersCard key={i} card={card} onGo={onGo} />
        ) : card.tool === 'mail' ? (
          <LetterCard key={i} card={card} turn={turn} busy={busy} onGo={onGo} />
        ) : card.tool === 'triage' ? (
          <TriageCard key={i} card={card} onGo={onGo} />
        ) : card.tool === 'file' ? (
          <FileCard key={i} card={card} turn={turn} onGo={onGo} />
        ) : card.tool === 'documents' ? (
          <DocumentsCard key={i} card={card} onGo={onGo} />
        ) : card.tool === 'document' ? (
          <DocumentCard key={i} card={card} turn={turn} busy={busy} onGo={onGo} />
        ) : (
          <AnswerCard key={i} card={card} onGo={onGo} />
        ),
      )}

      {turn.choice && (
        <div className="flex flex-col gap-2">
          <p className="text-sm">{tr('Подходит несколько мест. О каком вы спрашиваете?')}</p>
          <ul className="flex flex-col gap-1.5">
            {turn.choice.options.map((o) => (
              <li key={o.value}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  className="h-auto min-h-10 w-full justify-start whitespace-normal py-1.5 text-left md:min-h-8"
                  onClick={() => void ask(turn.question, turn.project, { label: o.label, pick: { tool: turn.choice!.tool, args: { ...turn.choice!.args, [turn.choice!.arg]: o.value } } })}
                >
                  {o.label}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(again || turn.status === 'stopped') && (
        <Button type="button" variant="outline" size="sm" className="self-start" disabled={busy} onClick={() => retry(turn)}>
          <RotateCcw />
          {tr('Спросить ещё раз')}
        </Button>
      )}
    </article>
  )
}

function Starters({ code, mail, letter, document, onAsk }: { code: string | undefined; mail: boolean; letter: Letter | undefined; document: string | undefined; onAsk: (q: string) => void }) {
  const modules = useProjectModules(code)
  const questions = [
    ...(document ? [tr('О чём этот документ?')] : []),
    tr('Что у меня просрочено?'),
    ...(code ? [tr('Когда ближайшее совещание?'), ...(modules?.includes('schedule') ? [tr('Какие работы отстают от графика?')] : []), tr('Какие задачи заблокированы?')] : []),
    ...(mail ? [tr('Разбери почту за сегодня')] : []),
  ]
  return (
    <div className="flex flex-1 flex-col justify-end gap-4 pb-2">
      <div className="flex flex-col gap-1.5">
        <h3 className="text-base font-semibold">{mail ? tr('Спросите о проекте или почте') : tr('Спросите о проекте')}</h3>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {mail
            ? tr('Помощник найдёт задачи, совещания, работы и письма, прочитает документы. Он видит только то, что доступно вам, и ничего не меняет.')
            : tr('Помощник найдёт задачи, совещания и работы, прочитает документы. Он видит только то, что доступно вам, и ничего не меняет.')}
        </p>
      </div>
      <ul className="flex flex-col gap-1.5">
        {letter && (
          <li>
            <Button type="button" variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal py-2 text-left font-normal md:min-h-9" onClick={() => void summarize(letter)}>
              {tr('Пересказать открытое письмо')}
            </Button>
          </li>
        )}
        {questions.map((q) => (
          <li key={q}>
            <Button type="button" variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal py-2 text-left font-normal md:min-h-9" onClick={() => onAsk(q)}>
              {q}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Подключена ли почта и какое письмо открыто на экране: «о чём это письмо?» */
function useOpenLetter(): { mail: boolean; letter: Letter | undefined } {
  const client = useQueryClient()
  const { data: perms } = useQuery(myTenantPermissionsQuery)
  const { data: account } = useQuery({ ...mailAccountQuery, enabled: perms?.includes('mail.connect') ?? false })
  const id = useRouterState({ select: (s) => (s.location.pathname === '/mail' ? (s.location.search as { m?: string }).m : undefined) })
  const { data: message } = useQuery({ ...mailMessageQuery(id ?? ''), enabled: false })
  if (!account || !id) return { mail: !!account, letter: undefined }
  const known = message ?? findListItem(client, id)
  return { mail: true, letter: { id, conversation_id: findListItem(client, id)?.conversation_id ?? null, from: known?.from.name || known?.from.address, subject: known?.subject } }
}

/** Панель помощника: справа от страницы на компьютере, на весь экран на телефоне. Страница рядом остаётся рабочей. */
export default function AssistantPanel() {
  const { code } = useParams({ strict: false }) as { code?: string }
  const { turns } = useAssistant()
  const { mail, letter } = useOpenLetter()
  // открыт просмотрщик документа: «о чём этот документ?»
  const document_ = useRouterState({ select: (s) => /^\/projects\/[^/]+\/(?:plan|document)\/([0-9a-f-]{36})$/.exec(s.location.pathname)?.[1] })
  const { data: model, isError } = useQuery(assistantWarmQuery)
  const google = useModel()?.terms.startsWith('google')
  const [text, setText] = useState('')
  const panel = useRef<HTMLElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const follow = useRef(true)
  const last = turns.at(-1)
  const busy = last?.status === 'running'

  useVisibleHeight(panel)
  useEffect(() => {
    // на телефоне сразу не фокусируем: клавиатура закрыла бы половину подсказок
    if (window.matchMedia('(min-width: 64rem)').matches) input.current?.focus()
  }, [])
  // Последний вопрос держим сверху, ответ растёт вниз; прокрутил сам — больше не двигаем
  useEffect(() => {
    const el = log.current
    const turn = el?.lastElementChild as HTMLElement | null
    if (el && turn && follow.current) el.scrollTo({ top: turn.offsetTop - 12 })
  }, [turns])

  const close = () => {
    setAssistantOpen(false)
    document.querySelector<HTMLElement>('[data-assistant-button]')?.focus()
  }
  const onGo = () => {
    if (!window.matchMedia('(min-width: 64rem)').matches) setAssistantOpen(false)
  }
  const send = (question: string) => {
    const q = question.trim()
    if (!q || busy) return
    follow.current = true
    setText('')
    void ask(q, code ?? null, { letter, document: document_ ? { id: document_ } : undefined })
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send(text)
    }
  }

  return (
    <aside
      ref={panel}
      aria-label={tr('Помощник')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
      className={cn(
        'print:!hidden fixed z-40 flex flex-col bg-background',
        'max-lg:inset-x-0 max-lg:top-[var(--vv-top,0px)] max-lg:h-[var(--vv-height,100dvh)] max-lg:pt-[env(safe-area-inset-top)] max-lg:pb-[env(safe-area-inset-bottom)]',
        'lg:inset-y-0 lg:right-0 lg:w-96 lg:border-l lg:shadow-xl min-[90rem]:shadow-none',
      )}
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-card pl-4 pr-1.5">
        <Bot className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="min-w-0 truncate text-sm font-semibold">{tr('Помощник')}</h2>
        <span className={cn('truncate rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground', code && 'ident')}>{code ?? (letter ? tr('открытое письмо') : tr('все проекты'))}</span>
        <div className="ml-auto flex shrink-0">
          {turns.length > 0 && (
            <Button type="button" variant="ghost" size="icon" onClick={() => { newConversation(); input.current?.focus() }} aria-label={tr('Новый разговор')} title={tr('Новый разговор')}>
              <SquarePen />
            </Button>
          )}
          <Button type="button" variant="ghost" size="icon" onClick={close} aria-label={tr('Закрыть')} title={tr('Закрыть (Esc)')}>
            <X />
          </Button>
        </div>
      </header>

      <div
        ref={log}
        onWheel={() => (follow.current = false)}
        onTouchMove={() => (follow.current = false)}
        className="relative flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-4 py-4"
      >
        {turns.length === 0 ? <Starters code={code} mail={mail} letter={letter} document={document_} onAsk={send} /> : turns.map((t) => <TurnView key={t.id} turn={t} busy={busy} loading={model === 'loading'} onGo={onGo} />)}
      </div>

      <form
        className="shrink-0 border-t bg-card px-3 pb-2 pt-3"
        onSubmit={(e) => {
          e.preventDefault()
          send(text)
        }}
      >
        {(model === 'offline' || isError) && !last?.error && <p className="pb-2 text-sm text-destructive">{google ? tr('Помощник сейчас недоступен: Google не отвечает или не принял ключ.') : tr('Помощник сейчас недоступен: компьютер с моделью не отвечает.')}</p>}
        <div className="flex items-end gap-2 rounded-lg border border-input bg-background p-1.5 focus-within:border-ring">
          <textarea
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            maxLength={1000}
            aria-label={tr('Вопрос помощнику')}
            placeholder={mail ? tr('Спросите о проекте или почте…') : tr('Спросите о проекте…')}
            className="field-sizing-content max-h-36 min-h-9 flex-1 resize-none bg-transparent px-1.5 py-1.5 text-base outline-none placeholder:text-muted-foreground md:text-sm"
          />
          {busy ? (
            <Button key="stop" type="button" variant="dark" size="icon-sm" onClick={stopAssistant} aria-label={tr('Остановить')} title={tr('Остановить')}>
              <Square className="fill-current" />
            </Button>
          ) : (
            <Button key="ask" type="submit" size="icon-sm" disabled={!text.trim()} aria-label={tr('Спросить')} title={tr('Спросить (Enter)')}>
              <ArrowUp />
            </Button>
          )}
        </div>
        <FreeWarning className="pt-2" />
        <p className="pt-1.5 text-center text-xs text-muted-foreground">
          {tr('Помощник может ошибиться. Точные данные — в карточках.')}
          {google && ` ${tr('Отвечает Google Gemini.')}`}
        </p>
      </form>
    </aside>
  )
}
