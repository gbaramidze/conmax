// Вложения писем: пересказ и вопросы. Файл берёт функция mail токеном самого человека; его текст живёт, пока готовится ответ,
// и в базу не попадает. Читаются PDF с текстом, Word, Excel и текстовые файлы, с моделью Google — ещё сканы и фото (recognize.ts);
// об остальном говорим прямо.
import { mailFile, type MailContext, MailFailure, openLetter, type LetterRef, type Message, type Send } from './mailbox.ts'
import { type Passage, passagesOf, scanned } from './passages.ts'
import type { Lang } from './prompt.ts'
import { askDocument, briefDocument } from './reading.ts'
import { isPicture, MAX_SCAN_PAGES, recognize, type Seen } from './recognize.ts'

type Attachment = Message['attachments'][number]
/** ok — прочитан; scan — в PDF нет текста; other — фото, чертёж, архив; large — больше предела; broken — не открылся (пароль, испорчен) */
export type FileState = 'ok' | 'scan' | 'other' | 'large' | 'broken'

const READABLE = /\.(?:pdf|docx|xlsx|xlsm|txt|csv|md|html?|json|xml)$/i
export const readable = (name: string) => READABLE.test(name) || isPicture(name)
/** Разбор файла идёт в памяти функции */
const MAX_BYTES = 15 * 1024 * 1024
/** Текста больше — читаем начало: это сотни страниц */
const MAX_CHARS = 600_000

/** seen — текст прочитан с картинки (скан или фото), about — что на ней */
interface Loaded { state: FileState; list: Passage[]; pages: number | null; cut: boolean; seen: boolean; about: string }

async function load(ctx: MailContext, letter: string, file: Attachment, send: Send): Promise<Loaded> {
  const none = (state: FileState): Loaded => ({ state, list: [], pages: null, cut: false, seen: false, about: '' })
  /** Текст с картинки; pages — страниц в скане, null — фото */
  const look = async (bytes: Uint8Array, pages: number | null, otherwise: FileState): Promise<Loaded> => {
    if (pages !== null && pages > MAX_SCAN_PAGES) return none(otherwise)
    send('step', { stage: 'read', tool: 'file_look' })
    const got: Seen | null = await recognize(ctx, letter, file, bytes, pages)
    if (!got) return none(otherwise)
    return { state: 'ok', list: passagesOf(got.pages, 0, pages !== null), pages, cut: got.cut, seen: true, about: got.about }
  }
  if (!readable(file.name)) return none('other')
  if (file.size > MAX_BYTES) return none('large')
  const bytes = await mailFile(ctx, letter, file.id)
  if (bytes === null || bytes.length > MAX_BYTES) return none('large')
  if (isPicture(file.name)) return await look(bytes, null, 'other')
  let scan: number
  try {
    // разборщики файлов нужны редко: загружаются с первым вложением
    const { extractPages } = await import('../_shared/file-text.ts')
    const { paged, pages } = await extractPages(bytes, file.name)
    const tidy = pages.map((p) => p.replace(/\u0000/g, '').replace(/[ \t\u00a0\u202f]+/g, ' ').replace(/(?:\| ?){2,}/g, '| ').replace(/\n{3,}/g, '\n\n').trim())
    if (!scanned(tidy)) {
      let left = MAX_CHARS
      const kept = tidy.map((p) => {
        const part = p.slice(0, Math.max(0, left))
        left -= p.length
        return part
      })
      return { state: 'ok', list: passagesOf(kept, 0, paged), pages: paged ? pages.length : null, cut: left < 0, seen: false, about: '' }
    }
    if (!paged) return none('broken')
    scan = pages.length
  } catch (e) {
    console.error('assistant: file —', e instanceof Error ? e.message : e)
    return none('broken')
  }
  return await look(bytes, scan, 'scan')
}

const card = (m: Message, target: LetterRef, file: Attachment, got: Loaded) => ({
  id: m.id, conversation_id: target.conversation_id, subject: m.subject, from: m.from.name || m.from.address, received_at: m.received_at,
  attachment_id: file.id, name: file.name, size: file.size, state: got.state, pages: got.pages, cut: got.cut, seen: got.seen,
})

const memo = 'mail: a file is shown'
export const SILENT: Record<Lang, string> = { ru: 'В файле этого нет.', ka: 'ფაილში ეს არ წერია.', en: 'The file does not say this.' }

/** Кнопка «Кратко» у вложения и вопрос о нём. События card, brief, portion { part, parts }, answer */
export async function showFile(ctx: MailContext, target: LetterRef, attachment: string, question: string, from: number, send: Send): Promise<void> {
  const { m } = await openLetter(ctx, target)
  const file = m.attachments.find((a) => a.id === attachment)
  if (!file) throw new MailFailure('mail_missing')
  const got = await load(ctx, m.id, file, send)
  send('card', { tool: 'file', args: {}, data: card(m, target, file, got) })
  if (got.state !== 'ok') return send('answer', { text: '', grounded: true, memo })
  send('step', { stage: 'read', tool: 'file_text' })
  if (question) return await answer(ctx, question, file, got, send)
  await retell(ctx, file, got, from, send)
}

async function retell(ctx: MailContext, file: Attachment, got: Loaded, from: number, send: Send): Promise<void> {
  // фото без текста: пересказывать нечего, говорим, что на нём
  if (got.list.length === 0) send('brief', { brief: { main: { text: got.about || SILENT[ctx.lang], ok: true }, todo: [], points: [], dates: [], sums: [], more: 0 }, done: true })
  else send('portion', { ...(await briefDocument(ctx, file.name, got.list, from, send)) })
  send('answer', { text: '', grounded: true, memo })
}

async function answer(ctx: MailContext, question: string, file: Attachment, got: Loaded, send: Send): Promise<void> {
  const found = got.list.length > 0 ? await askDocument(ctx, question, file.name, got.list) : null
  if (!found) return send('answer', { text: [SILENT[ctx.lang], got.about].filter(Boolean).join(' '), grounded: true, memo })
  send('answer', { text: found.answer, check: found.check, quote: found.quote, source: { name: file.name, page: found.page }, grounded: true, memo })
}

/** Файлов письма, в которых ищем ответ: каждый — скачивание и чтение */
const FILES = 3

/**
 * Вопрос в разговоре о вложении письма. brief — просят пересказать. false — читаемых вложений нет или ответа в них нет:
 * тогда говорит письмо (mail.ts).
 */
export async function askFiles(ctx: MailContext, m: Message, target: LetterRef, question: string, brief: boolean, send: Send): Promise<boolean> {
  const wanted = m.attachments.filter((a) => named(question, a.name))
  // сначала документы: картинка чаще логотип из подписи
  const files = (wanted.length > 0 ? wanted : m.attachments).filter((a) => readable(a.name)).sort((a, b) => Number(isPicture(a.name)) - Number(isPicture(b.name))).slice(0, FILES)
  for (const file of files) {
    ctx.signal.throwIfAborted()
    send('step', { stage: 'read', tool: 'file' })
    const got = await load(ctx, m.id, file, send)
    if (got.state !== 'ok') {
      if (files.length > 1) continue
      send('card', { tool: 'file', args: {}, data: card(m, target, file, got) })
      send('answer', { text: '', grounded: true, memo })
      return true
    }
    send('step', { stage: 'read', tool: 'file_text' })
    if (brief) {
      send('card', { tool: 'file', args: {}, data: card(m, target, file, got) })
      await retell(ctx, file, got, 0, send)
      return true
    }
    const found = got.list.length > 0 ? await askDocument(ctx, question, file.name, got.list) : null
    if (!found) continue
    send('card', { tool: 'file', args: {}, data: card(m, target, file, got) })
    send('answer', { text: found.answer, check: found.check, quote: found.quote, source: { name: file.name, page: found.page }, grounded: true, memo })
    return true
  }
  return false
}

/** «В файле invoice-2231», «в договоре» при «Договор аренды.pdf» */
function named(question: string, file: string): boolean {
  const own = file.replace(/\.\w+$/, '').toLowerCase().split(/[^\p{L}\d]+/u).filter((w) => w.length > 3)
  const q = question.toLowerCase()
  return own.some((w) => q.includes(/\d/.test(w) ? w : w.slice(0, Math.max(4, w.length - 2))))
}
