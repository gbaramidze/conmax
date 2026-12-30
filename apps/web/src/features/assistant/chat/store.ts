import { useSyncExternalStore } from 'react'
import { assistantEvents, type ErrorCode, errorOf } from '@/features/assistant/chat/stream'
import { tr } from '@/lib/tr'

/**
 * Разговор с помощником (функция `assistant`). Живёт в этой вкладке: sessionStorage, с номером человека, чтобы вошедший следом
 * не увидел чужого. На сервере текст не остаётся. Выход из CONMAX и «Новый разговор» его стирают.
 */

type Json = Record<string, unknown>
export interface Card { tool: string; args: Json; data: Json }
export interface Choice { tool: string; args: Json; arg: 'place' | 'floor'; options: { value: string; label: string }[] }
/** n из of — которое письмо разбирается */
export type Stage = { stage: 'think' | 'read' | 'write'; tool?: string; n?: number; of?: number }
/** Письмо, о котором речь; тему и отправителя функция использует, чтобы понять «его письмо», «второе» */
export interface Letter { id: string; conversation_id: string | null; from?: string; subject?: string }
/** ok = false — с письмом не сошлось */
export interface Line { text: string; ok: boolean }
/** value и quote — из письма, text — пояснение модели */
export interface Marked extends Line { value: string; quote: string }
/** points — главное по пунктам, вместо просьб: у документа, а не у письма */
export interface Brief { main: Line | null; todo: (Line & { by: string | null })[]; points?: Line[]; dates: Marked[]; sums: Marked[]; more: number }

export type Verdict = 'act' | 'know' | 'other' | 'skip'
/** Дело человека в CONMAX, похоже, о том же */
export interface Related { kind: 'task' | 'document'; key: string | null; title: string; project: string; place: string | null; status: string | null; due: string | null; link: string }
/** Совет по письму (функция assistant, advice.ts): verdict и reason решает код, gist и todo — слова модели */
export interface Advice {
  verdict: Verdict
  reason: string
  topic: string
  own: boolean
  answered: string | null
  gist: Line | null
  todo: (Line & { by: string | null })[]
  related: Related[]
  lang: string | null
  position: string | null
  about: boolean
}
/** Письмо в разборе почты; verdict = null — до него ещё не дошли */
export interface Sorted {
  id: string
  from: string
  subject: string
  received_at: string
  is_read: boolean
  verdict: Verdict | 'answered' | null
  what: string | null
  by: string | null
  gist: string | null
  reason: string | null
  topic: string | null
}
/** Длинный документ пересказывается частями: part — которая, с нуля */
export interface Portion { part: number; parts: number }
/** Откуда ответ: файл или документ, страница PDF, ссылка */
export interface Source { name: string; page: number | null; revision?: string; link?: string }

/** Конец перевода: check — числа, которые не сошлись с письмом, next — откуда продолжать длинное письмо */
export interface Translated { to: string; check: string[]; untranslated: boolean; next: number | null; to_ai: boolean }

/** Перевод идёт кусками письма: words продолжает кусок i, again — он пишется заново */
export type Words = { type: 'words'; i: number; text: string } | { type: 'again'; i: number }
export const addWords = (parts: Record<number, string>, e: Words): Record<number, string> => ({ ...parts, [e.i]: e.type === 'again' ? '' : (parts[e.i] ?? '') + e.text })
export const wordsOf = (parts: Record<number, string>): string => Object.keys(parts).map(Number).sort((a, b) => a - b).map((i) => parts[i]).join('').trim()

export interface Turn {
  id: number
  question: string
  /** что показать вместо вопроса: выбранное место */
  label?: string
  project: string | null
  status: 'running' | 'done' | 'stopped'
  step: Stage | null
  cards: Card[]
  choice: Choice | null
  /** null — фраза не прошла сверку с данными; undefined — ещё не пришла */
  answer?: string | null
  /** false — модель ответила, не обращаясь к данным */
  grounded: boolean
  memo: string
  error: ErrorCode | null
  startedAt: number
  pick?: { tool: string; args: Json }
  /** письмо, открытое на экране, когда задан вопрос */
  letter?: Letter
  /** нажата кнопка «Кратко»; false — только само письмо, без переписки */
  whole?: boolean
  brief?: Brief
  /** «Переведи это письмо» */
  translation?: Record<number, string>
  translated?: Translated
  advice?: Advice
  /** документ проекта, открытый на экране; from — с какой части продолжить пересказ */
  document?: { id: string; from?: number }
  portion?: Portion
  source?: Source | null
  /** слова письма или документа, из которых взят ответ, и «ответ с письмом не сошёлся» */
  quote?: string | null
  check?: boolean
}

interface State { open: boolean; turns: Turn[] }

const KEY = 'buildos:assistant-chat'
const KEEP = 20
const listeners = new Set<() => void>()
let state: State = { open: false, turns: [] }
let owner: string | null = null
let running: AbortController | null = null
let nextId = 1

function set(patch: Partial<State>): void {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}

function save(): void {
  try {
    if (!owner || state.turns.length === 0) sessionStorage.removeItem(KEY)
    else sessionStorage.setItem(KEY, JSON.stringify({ owner, turns: state.turns.filter((t) => t.status !== 'running') }))
  } catch {
    /* нет места или приватный режим: разговор просто не переживёт обновление страницы */
  }
}

/** Чей это разговор: сменился человек — чужое не показываем */
export function setAssistantOwner(userId: string): void {
  if (owner === userId) return
  owner = userId
  running?.abort()
  let turns: Turn[] = []
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { owner: string; turns: Turn[] } | null
    if (saved?.owner === userId && Array.isArray(saved.turns)) turns = saved.turns
    else sessionStorage.removeItem(KEY)
  } catch {
    /* испорченная запись: начинаем заново */
  }
  nextId = Math.max(0, ...turns.map((t) => t.id)) + 1
  set({ turns })
}

export const setAssistantOpen = (open: boolean) => set({ open })
export const toggleAssistant = () => set({ open: !state.open })
export const stopAssistant = () => running?.abort()

export function newConversation(): void {
  running?.abort()
  set({ turns: [] })
  save()
}

/** Выход из CONMAX */
export function forgetAssistant(): void {
  running?.abort()
  owner = null
  set({ open: false, turns: [] })
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    /* нечего стирать */
  }
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
export const useAssistant = (): State => useSyncExternalStore(subscribe, () => state)
export const useAssistantOpen = (): boolean => useSyncExternalStore(subscribe, () => state.open)

type Event =
  | ({ type: 'step' } & Stage)
  | ({ type: 'card' } & Card)
  | ({ type: 'choice' } & Choice)
  | { type: 'answer'; text: string | null; grounded: boolean; memo: string; quote?: string | null; check?: boolean; source?: Source | null }
  | { type: 'advice'; advice: Advice }
  | ({ type: 'portion' } & Portion)
  | { type: 'brief'; brief: Brief; done: boolean }
  | Words
  | { type: 'subject' }
  | ({ type: 'translated' } & Translated)
  | { type: 'error'; code: ErrorCode }

const refOf = (d: Json): Letter => ({ id: String(d.id), conversation_id: (d.conversation_id as string | null) ?? null, from: String(d.from ?? ''), subject: String(d.subject ?? '') })

/** «Второе письмо», «а какой там срок?» — о последнем показанном списке и последнем письме */
function lettersBefore(): { listed: Letter[]; last: Letter | null } {
  const cards = state.turns.slice(-3).flatMap((t) => t.cards)
  const list = cards.findLast((c) => c.tool === 'mails' || c.tool === 'triage')
  const one = cards.findLast((c) => c.tool === 'mail')
  return { listed: list ? (list.data.items as Json[]).map(refOf) : [], last: one ? refOf(one.data) : null }
}

/** Кнопка «Кратко»: пересказ письма, whole — вместе с перепиской */
export function summarize(letter: Letter, whole = true): Promise<void> {
  set({ open: true })
  return ask(tr('Кратко: {{subject}}', { subject: letter.subject || tr('(без темы)') }), null, { letter, whole })
}

export async function ask(question: string, project: string | null, extra: Pick<Turn, 'label' | 'pick' | 'letter' | 'whole' | 'document'> = {}): Promise<void> {
  if (running) return
  const controller = new AbortController()
  running = controller
  const id = nextId++
  const history = state.turns.filter((t) => t.answer || t.memo).slice(-3).map((t) => ({ question: t.question, answer: t.answer ?? '', memo: t.memo }))
  const before = lettersBefore()
  const turn: Turn = { id, question, project, status: 'running', step: { stage: 'think' }, cards: [], choice: null, grounded: true, memo: '', error: null, startedAt: Date.now(), ...extra }
  set({ turns: [...state.turns.slice(1 - KEEP), turn] })
  const patch = (change: Partial<Turn> | ((t: Turn) => Partial<Turn>)) =>
    set({ turns: state.turns.map((t) => (t.id === id ? { ...t, ...(typeof change === 'function' ? change(t) : change) } : t)) })

  try {
    const body =
      extra.whole === undefined
        ? { action: 'ask', question, project, history, pick: extra.pick, letter: extra.letter, document: extra.document, ...before }
        : { action: 'brief', id: extra.letter?.id, conversation_id: extra.letter?.conversation_id, whole: extra.whole }
    let finished = false
    for await (const e of assistantEvents<Event>(body, controller.signal)) {
      if (e.type === 'step') patch({ step: { stage: e.stage, tool: e.tool, n: e.n, of: e.of } })
      // списки писем приходят несколько раз: сразу и по мере разбора
      else if (e.type === 'card') patch((t) => ({ cards: [...t.cards.filter((c) => c.tool !== e.tool || (e.tool !== 'mails' && e.tool !== 'triage')), { tool: e.tool, args: e.args, data: e.data }] }))
      else if (e.type === 'brief') patch({ brief: e.brief })
      else if (e.type === 'advice') patch({ advice: e.advice })
      else if (e.type === 'portion') patch({ portion: { part: e.part, parts: e.parts } })
      else if (e.type === 'words' || e.type === 'again') patch((t) => ({ translation: addWords(t.translation ?? {}, e) }))
      else if (e.type === 'translated') patch({ translated: e })
      else if (e.type === 'subject') continue
      else {
        finished = true
        if (e.type === 'choice') patch({ choice: { tool: e.tool, args: e.args, arg: e.arg, options: e.options } })
        else if (e.type === 'answer') patch({ answer: e.text, grounded: e.grounded, memo: e.memo, quote: e.quote, check: e.check, source: e.source })
        else patch({ error: e.code })
      }
    }
    if (!finished) patch({ error: 'failed' }) // связь оборвалась до ответа
    patch({ status: 'done', step: null })
  } catch (e) {
    if (controller.signal.aborted) patch({ status: 'stopped', step: null })
    else patch({ status: 'done', step: null, error: await errorOf(e) })
  } finally {
    if (running === controller) running = null
    save()
  }
}

export function retry(turn: Turn): void {
  if (running) return
  set({ turns: state.turns.filter((t) => t.id !== turn.id) })
  void ask(turn.question, turn.project, { label: turn.label, pick: turn.pick, letter: turn.letter, whole: turn.whole, document: turn.document })
}
