// Помощник: чат внутри CONMAX на своей модели или на Google Gemini (model.ts). Описание — docs: 04-modules/33-assistant-chat.md.
// Функция работает обычным входом сотрудника и вызывает базу его же токеном: права те же, что в самом CONMAX (миграция 189).
// Модель не получает ни токена, ни доступа к базе: она просит инструмент, инструмент выполняет эта функция, только чтение.
//
//   { action: 'status' } → { enabled, terms, pictures } — настроена ли модель, чья она (own, google, google_free) и читает ли сканы и фото
//   { action: 'warm' }   → { state }                   — открыли чат: загрузить модель заранее
//   { action: 'ask', question, project?, locale?, history?, pick?, letter?, listed?, last? } → поток событий (text/event-stream);
//     document — открытый на экране документ проекта { id, from? }
//     letter — открытое на экране письмо, listed — письма показанного списка, last — письмо прошлого ответа { id, conversation_id, from, subject }
//   { action: 'brief', id, conversation_id?, whole? } → тот же поток: пересказ письма (кнопка «Кратко»), события card, brief, answer
//   { action: 'translate', id, conversation_id?, to, from? } → перевод письма: события subject, refs, words, again, translated (mail.ts, refs.ts)
//   { action: 'advise', id, conversation_id? } → «Что мне делать?»: события card, advice, answer (advice.ts)
//   { action: 'draft', id, conversation_id?, choice: 'yes' | 'no' | 'ask', note? } → черновик ответа: события words, again, drafted
//   { action: 'file', id, conversation_id?, attachment, question?, from? } → вложение письма: события card, brief, portion, answer (files.ts)
//     step   { stage: 'think' | 'read' | 'write', tool? } — чем занят
//     card   { tool, args, data }                         — данные базы, рисует сайт
//     choice { tool, args, arg, options }                 — подходит несколько мест, пусть выберет человек
//     answer { text | null, grounded, memo }              — фраза после сверки с данными (facts.ts); null — не прошла
//     brief  { brief: { main, todo, dates, sums }, done } — пересказ письма (mail.ts); ok = false у строки — не сошлась с письмом
//     error  { code: 'offline' | 'busy' | 'quota' | 'key' | 'failed' | 'timeout' | 'mail_…' }
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { checkArgs } from '../mcp/tools.ts'
import { forModel, mainRecord } from './compact.ts'
import { checkPhrase, wrongMain, wrongState } from './facts.ts'
import { aboutMail, aboutOpen, refersBack } from './letters.ts'
import type { Me } from './advice-rules.ts'
import { type Choice, draftReply, showAdvice } from './advice.ts'
import { answerDocuments } from './docs.ts'
import { aboutDocs, aboutOpenDoc } from './passages.ts'
import { answerMail, showLetter, translateLetter } from './mail.ts'
import { type LetterRef, type MailContext, MailFailure } from './mailbox.ts'
import { showFile } from './files.ts'
import { findPerson } from './names.ts'
import { chat, configured, google, type Message, ModelProblem, state, terms, type ToolCall, warm } from './model.ts'
import { ASSISTANT_TOOLS, cleanAnswer, contextLine, DOCS_TOOL, type Lang, langOf, MAIL_TOOL, rightLanguage, rightScope, SYSTEM } from './prompt.ts'
import { summaryOf } from './summary.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

/** Подробности разговора в журнале функций — только для проверки на своём компьютере: там есть текст ответов */
const DEBUG = Deno.env.get('ASSISTANT_DEBUG') === '1'

/** Строк из базы за раз: карточка показывает 10, остальные раскрывает без запроса; модели уходит 10 (compact.ts) */
const PAGE = 50
const MAX_STEPS = 4
const MAX_QUESTION = 1000
const TOTAL_MS = 240_000

type Json = Record<string, unknown>
interface Turn { question: string; answer: string; memo: string }
interface Pick { tool: string; args: Json }

const ERRORS: Record<string, string> = {
  project_not_found: 'Project not found, or this employee cannot see it.',
  place_not_found: 'There is no such place in this project.',
  floor_not_found: 'There is no such floor in this project.',
  task_not_found: 'Task not found, or this employee cannot see it.',
  meeting_not_found: 'Meeting not found, or this employee cannot see it.',
  argument_invalid: 'An argument has an invalid value.',
}

type ToolResult = { data: Json } | { error: string }

async function runTool(db: SupabaseClient, name: string, args: Json): Promise<ToolResult> {
  const { data, error } = await db.rpc('assistant_tool', { p_tool: name, p_args: args })
  if (!error) return { data: data as Json }
  if (error.code === '42501') return { error: 'No access: this employee may not see this data. It does not mean that there is no data.' }
  if (ERRORS[error.message]) return { error: ERRORS[error.message] }
  console.error(`assistant: ${name} — ${error.code} ${error.message}`)
  return { error: 'CONMAX could not read this data now.' }
}

/** Должность, «Чем я занимаюсь» и свои дела — для совета по письму. Не прочиталось — совет даётся без них */
async function aboutMe(db: SupabaseClient): Promise<Me | null> {
  const { data, error } = await db.rpc('assistant_me')
  if (error) console.error(`assistant: assistant_me — ${error.code}`)
  return error ? null : (data as Me)
}
const once = <T>(load: () => Promise<T>) => {
  let got: Promise<T> | null = null
  return () => (got ??= load())
}

/** Варианты места человеческими словами: «Корпус 1 · Секция 1 · Этаж 5» вместо K1.S1.F05 */
async function describePlaces(db: SupabaseClient, project: string, options: { path?: string; name: string }[]) {
  const paths = options.map((o) => o.path).filter((p): p is string => !!p)
  const all = [...new Set(paths.flatMap((p) => p.split('.').map((_, i, parts) => parts.slice(0, i + 1).join('.'))))]
  const { data } = await db.from('locations').select('path, name, projects!inner(code)').eq('projects.code', project).is('deleted_at', null).in('path', all)
  const names = new Map((data ?? []).map((l) => [String(l.path), String(l.name)]))
  return options.filter((o) => o.path).slice(0, 12).map((o) => ({
    value: o.path!,
    label: o.path!.split('.').map((_, i, parts) => names.get(parts.slice(0, i + 1).join('.'))).filter(Boolean).join(' · ') || o.name,
  }))
}

/** Имена команды проекта — тех, кого видит сам человек */
async function teamOf(db: SupabaseClient, project: string): Promise<string[]> {
  const { data } = await db.from('project_members').select('users!project_members_user_id_fkey(full_name), projects!inner(code)').eq('projects.code', project)
  return (data ?? []).map((m) => (m.users as unknown as { full_name: string } | null)?.full_name ?? '').filter(Boolean)
}

/** Что показали человеку — одной строкой для следующего вопроса («а у Чертёжкиной?», «подробнее про первую») */
function memoOf(tool: string, args: Json, data: Json): string {
  const items = Array.isArray(data.items) ? (data.items as Json[]) : []
  const keys = items.map((i) => i.key).filter(Boolean).slice(0, 10).join(', ')
  return `${tool} ${JSON.stringify(args)}${keys ? `: ${keys}` : ''}`.slice(0, 400)
}

function readTurns(value: unknown): Turn[] {
  if (!Array.isArray(value)) return []
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
  return value
    .slice(-3)
    .map((t) => ({ question: text(t?.question, 500), answer: text(t?.answer, 600), memo: text(t?.memo, 800) }))
    .filter((t) => t.question)
    // пересказ письма — чужие слова: в разговор с инструментами он не возвращается
    .map((t) => (/^(?:mail|documents)\b/.test(t.memo) ? { ...t, answer: '' } : t))
}

const readRef = (v: unknown): LetterRef | null => {
  const r = v as { id?: unknown; conversation_id?: unknown; from?: unknown; subject?: unknown } | null
  const ID = /^[A-Za-z0-9_=-]{1,400}$/
  if (typeof r?.id !== 'string' || !ID.test(r.id)) return null
  const text = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').slice(0, 80) : undefined)
  return { id: r.id, conversation_id: typeof r.conversation_id === 'string' && ID.test(r.conversation_id) ? r.conversation_id : null, from: text(r.from), subject: text(r.subject) }
}

const readDoc = (v: unknown): { id: string; from: number } | null => {
  const d = v as { id?: unknown; from?: unknown } | null
  return typeof d?.id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(d.id) ? { id: d.id, from: Math.max(0, Math.floor(Number(d.from)) || 0) } : null
}

async function converse(
  db: SupabaseClient,
  input: { question: string; project: string | null; name: string; today: string; projects: { project: string; name: string }[]; lang: Lang; turns: Turn[]; pick: Pick | null; mail: MailContext; doc: { id: string; from: number } | null },
  send: (type: string, body: Json) => void,
  used: string[],
  signal: AbortSignal,
): Promise<void> {
  const { question, lang, turns } = input
  const context = contextLine({ today: input.today, name: input.name, open: input.project, projects: input.projects, lang })
  const messages: Message[] = [{ role: 'system', content: SYSTEM }]
  for (const t of turns) {
    messages.push({ role: 'user', content: t.question })
    messages.push({ role: 'assistant', content: [t.answer, t.memo && `(shown: ${t.memo})`].filter(Boolean).join('\n') || '…' })
  }
  messages.push({ role: 'user', content: `${context}\n\n${question}` })

  const sources: unknown[] = [input.today, input.name, input.projects]
  const memo: string[] = []
  const shown = new Set<string>()
  const lists: { items: Json[]; main: Json | null; summary: string | null }[] = []

  /** true — разговор остановлен: нужен выбор человека */
  const call = async (asked: string, raw: unknown, picked = false, from?: ToolCall['google']): Promise<boolean> => {
    let name = asked
    let tool = ASSISTANT_TOOLS.find((t) => t.name === name)
    let result: ToolResult
    let args: Json = {}
    if (!tool) result = { error: 'Unknown tool.' }
    else {
      let given = { ...(raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Json) : {}) }
      // размер страницы задаём сами; пустые строки модель ставит вместо «не указано»
      for (const [k, v] of Object.entries(given)) if (v === '' || k === 'limit' || k === 'offset') delete given[k]
      if ('project' in tool.inputSchema.properties) {
        const code = typeof given.project === 'string' ? given.project.trim().toUpperCase() : ''
        if (code) given.project = code
        else if (input.project) given.project = input.project
      }
      if (!picked) {
        const right = rightScope(name, given, question, turns.map((t) => t.question))
        name = right.name
        given = right.args
        tool = ASSISTANT_TOOLS.find((t) => t.name === name)!
      }
      if (typeof given.assignee === 'string' && given.assignee !== 'me' && typeof given.project === 'string')
        given.assignee = findPerson(given.assignee, await teamOf(db, given.project)) ?? given.assignee
      const checked = checkArgs(tool, given)
      if ('error' in checked) result = { error: checked.error }
      else {
        args = checked.args
        send('step', { stage: 'read', tool: name })
        used.push(name)
        result = await runTool(db, name, 'limit' in tool.inputSchema.properties ? { ...args, limit: PAGE } : args)
      }
    }
    if ('data' in result && Array.isArray(result.data.need_choice)) {
      const arg = args.place !== undefined ? 'place' : 'floor'
      const options = await describePlaces(db, String(args.project ?? ''), result.data.need_choice as { path?: string; name: string }[])
      if (options.length > 1) {
        send('choice', { tool: name, args, arg, options })
        return true
      }
    }
    messages.push({ role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args }, google: from }] })
    if ('data' in result) {
      const summary = summaryOf(name, result.data, args, lang)
      const compact = forModel(name, result.data, lang, args)
      const short = summary ? { summary, ...(compact as Json) } : compact
      sources.push(result.data, short)
      if (Array.isArray(result.data.items)) lists.push({ items: result.data.items as Json[], main: mainRecord(name, result.data, args)?.record ?? null, summary })
      const id = `${name}:${JSON.stringify(args)}`
      if (!shown.has(id)) {
        shown.add(id)
        memo.push(memoOf(name, args, result.data))
        send('card', { tool: name, args, data: result.data })
      }
      messages.push({ role: 'tool', tool_name: name, content: JSON.stringify(short).slice(0, 9000) })
    } else messages.push({ role: 'tool', tool_name: name, content: JSON.stringify(result) })
    return false
  }

  if (input.pick && (await call(input.pick.tool, input.pick.args, true))) return
  // Письма: ответ собирает mail.ts, в этот разговор (с инструментами) их текст не попадает
  const letters = () => answerMail(input.mail, question, send, used)
  const afterMail = /^mails?\b/.test(turns.at(-1)?.memo ?? '')
  if (!input.pick && (aboutMail(question) || (input.mail.open && aboutOpen(question)) || (afterMail && refersBack(question)))) return await letters()

  // Документы: тоже отдельно, их текст в этот разговор не попадает
  const before = /^documents: ([0-9a-f-]{36})$/.exec(turns.at(-1)?.memo ?? '')?.[1] ?? null
  const inText = input.projects.find((p) => new RegExp(`(?<![\\p{L}\\d])${p.project.replace(/[^\p{L}\d-]/gu, '')}(?![\\p{L}\\d])`, 'iu').test(question))?.project
  const documents = (open: string | null, from = 0) =>
    answerDocuments({ db, project: inText ?? input.project ?? (input.projects.length === 1 ? input.projects[0].project : null), name: input.name, today: input.today, lang, signal }, question, open, from, send, used)
  if (!input.pick) {
    if (input.doc && (input.doc.from > 0 || aboutOpenDoc(question))) return await documents(input.doc.id, input.doc.from)
    if (before && refersBack(question)) return await documents(before)
    if (aboutDocs(question)) return await documents(null)
  }

  const said = [question, ...turns.flatMap((t) => [t.question, t.answer, t.memo])]
  let retried = false
  for (let step = 0; step < MAX_STEPS + 1; step++) {
    signal.throwIfAborted()
    send('step', { stage: used.length > 0 ? 'write' : 'think' })
    const res = await chat(messages, signal)
    const calls = res.message.tool_calls ?? []
    // «А какой там срок?» после письма: ничего не выбрала — значит, о том же письме
    if (calls.some((c) => c.function.name === MAIL_TOOL) || (calls.length === 0 && afterMail && used.length === 0)) return await letters()
    if (calls.some((c) => c.function.name === DOCS_TOOL) || (calls.length === 0 && before && used.length === 0)) return await documents(null)
    if (calls.length > 0 && step < MAX_STEPS) {
      for (const c of calls.slice(0, 3)) if (await call(c.function.name, c.function.arguments, false, c.google)) return
      continue
    }
    const text = cleanAnswer(res.message.content ?? '', shown.size > 0, res.done_reason === 'length')
    const language = rightLanguage(text, lang)
    const facts = checkPhrase(text, sources, said) && !lists.some((l) => text !== l.summary && (wrongMain(text, l.items, l.main) || wrongState(text, l.items)))
    if (DEBUG) console.log(JSON.stringify({ text, raw: res.message.content, language, facts }))
    if (text && language && facts) {
      send('answer', { text, grounded: used.length > 0, memo: memo.join('; ') })
      return
    }
    if (shown.size === 1 && lists.length === 1) break // у списка есть готовая верная фраза
    if (retried || step >= MAX_STEPS) break
    // Одна попытка исправиться: дешевле, чем оставить человека без ответа
    retried = true
    messages.push({ role: 'assistant', content: text || '…' })
    messages.push({
      role: 'user',
      content: !language
        ? `[Write the same answer again. ${contextLine({ today: input.today, name: input.name, open: input.project, projects: [], lang }).match(/Reply in [^\]]*/)?.[0] ?? ''}]`
        : '[Write the answer again in one short sentence. Use only numbers, dates and titles that are in the tool result, or no numbers at all.]',
    })
  }
  send('answer', { text: shown.size === 1 ? (lists[0]?.summary ?? null) : null, grounded: used.length > 0, memo: memo.join('; ') })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' })
  let body: Json
  try {
    body = (await req.json()) as Json
  } catch {
    return json(400, { error: 'bad_request' })
  }

  if (body.action === 'status') return json(200, { enabled: configured, terms, pictures: google })
  if (!configured) return json(503, { error: 'not_configured' })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false, autoRefreshToken: false },
  })

  // state — только спросить о готовности, пока модель загружается
  if (body.action === 'warm' || body.action === 'state') {
    // право проверяет база: чужим модель не греем
    const { error } = await db.rpc('assistant_tool', { p_tool: 'list_projects', p_args: {} })
    if (error) return json(error.code === '42501' ? 403 : 401, { error: 'denied' })
    const now = await state()
    if (now === 'loading' && body.action === 'warm') {
      const task = warm().catch((e) => console.error('assistant: warm —', e instanceof Error ? e.message : e))
      ;(globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(task)
    }
    return json(200, { state: now })
  }

  const to = ['ru', 'ka', 'en'].includes(body.to as string) ? (body.to as Lang) : null
  const about = ['brief', 'translate', 'advise', 'draft', 'file'].includes(String(body.action))
  const choice = ['yes', 'no', 'ask'].includes(body.choice as string) ? (body.choice as Choice) : null
  const attachment = typeof body.attachment === 'string' && /^[A-Za-z0-9_=-]{1,600}$/.test(body.attachment) ? body.attachment : ''
  const note = typeof body.note === 'string' ? body.note.replace(/\s+/g, ' ').trim().slice(0, 500) : ''
  if (body.action !== 'ask' && !about) return json(400, { error: 'bad_request' })
  const question = typeof body.question === 'string' ? body.question.trim() : ''
  const letter = about ? readRef(body) : null
  if (about ? !letter || (body.action === 'translate' && !to) || (body.action === 'draft' && (!choice || (choice === 'ask' && !note))) || (body.action === 'file' && (!attachment || question.length > MAX_QUESTION)) : !question || question.length > MAX_QUESTION) return json(400, { error: 'bad_question' })

  const { data: log, error: beginError } = await db.rpc('assistant_begin')
  if (beginError) {
    const code = beginError.message === 'assistant_limit' ? 429 : beginError.code === '42501' ? 403 : beginError.code?.startsWith('PGRST3') ? 401 : 500
    if (code === 500) console.error(`assistant: assistant_begin — ${beginError.code}`)
    return json(code, { error: code === 429 ? 'limit' : code === 403 ? 'denied' : code === 401 ? 'signed_out' : 'failed' })
  }

  const stop = new AbortController()
  const used: string[] = []
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(TOTAL_MS)])
  const encoder = new TextEncoder()

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true
      const write = (s: string) => {
        if (!open) return
        try {
          controller.enqueue(encoder.encode(s))
        } catch {
          open = false // человек ушёл
        }
      }
      const send = (type: string, value: Json) => write(`data: ${JSON.stringify({ type, ...value })}\n\n`)
      // молчание дольше минуты прокси могут принять за обрыв
      const ping = setInterval(() => write(': ping\n\n'), 10_000)

      const work = (async () => {
        let status = 'ok'
        let code: string | null = null
        try {
          const [{ data: me }, projects] = await Promise.all([
            db.from('users').select('full_name, timezone, locale').eq('id', userId(req)).maybeSingle(),
            letter ? { error: 'not needed' } : runTool(db, 'list_projects', {}),
          ])
          const tz = me?.timezone || 'UTC'
          const today = new Date().toLocaleDateString('sv-SE', { timeZone: tz })
          const site = ['ru', 'ka', 'en'].includes(me?.locale) ? (me!.locale as Lang) : 'en'
          const lang = letter && !question ? site : langOf(question, site)
          const mail: MailContext = {
            auth: req.headers.get('Authorization') ?? '', name: me?.full_name ?? '', today, tz, lang, signal,
            me: once(() => aboutMe(db)),
            before: readTurns(body.history).map((t) => t.question), open: readRef(body.letter), last: readRef(body.last), listed: Array.isArray(body.listed) ? body.listed.slice(0, 50).map(readRef).filter((r) => r !== null) : [],
          }
          if (letter) {
            used.push(String(body.action))
            send('step', { stage: 'read', tool: 'mail' })
            if (body.action === 'translate') await translateLetter(mail, letter, to!, Math.max(0, Math.floor(Number(body.from)) || 0), send)
            else if (body.action === 'advise') await showAdvice(mail, letter, '', send)
            else if (body.action === 'file') await showFile(mail, letter, attachment, question, Math.max(0, Math.floor(Number(body.from)) || 0), send)
            else if (body.action === 'draft') await draftReply(mail, letter, choice!, note, send)
            else await showLetter(mail, letter, null, body.whole !== false, 1, send)
            return
          }
          const list = 'data' in projects ? (projects.data.items as { project: string; name: string }[]).map(({ project, name }) => ({ project, name })) : []
          const open = typeof body.project === 'string' && list.some((p) => p.project === body.project) ? body.project : list.length === 1 ? list[0].project : null
          const pick = body.pick as Pick | undefined
          await converse(
            db,
            {
              question,
              project: open,
              name: me?.full_name ?? '',
              today,
              projects: list,
              lang,
              turns: readTurns(body.history),
              pick: pick && typeof pick.tool === 'string' ? { tool: pick.tool, args: pick.args } : null,
              mail,
              doc: readDoc(body.document),
            },
            send,
            used,
            signal,
          )
        } catch (e) {
          if (stop.signal.aborted) status = 'stopped'
          else {
            status = 'error'
            code = e instanceof ModelProblem ? e.code : e instanceof MailFailure ? e.message : signal.aborted ? 'timeout' : 'failed'
            console.error(`assistant: ${code} —`, e instanceof Error ? e.message : e)
            send('error', { code })
          }
        } finally {
          clearInterval(ping)
          const { error } = await db.rpc('assistant_finish', { p_id: log, p_tools: used, p_status: status, p_error: code })
          if (error) console.error(`assistant: assistant_finish — ${error.code}`)
          if (open) {
            open = false
            try {
              controller.close()
            } catch { /* уже закрыт */ }
          }
        }
      })()
      ;(globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(work)
    },
    cancel() {
      stop.abort() // «Остановить» или закрытая вкладка: модель сразу освобождается
    },
  })
  return new Response(stream, { headers: { ...cors, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } })
})

/** Номер человека из токена. Подлинность уже проверили шлюз и база (assistant_begin). */
function userId(req: Request): string {
  try {
    const part = (req.headers.get('Authorization') ?? '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(part)).sub ?? ''
  } catch {
    return ''
  }
}
