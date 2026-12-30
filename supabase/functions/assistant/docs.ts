// Вопросы по документам проекта. Ищет и читает база правами самого человека: чего нет в его «Документах», нет и здесь.
// Документ — чужой текст: в разговор с инструментами он не попадает, отвечает отдельный запрос с цитатой (reading.ts).
// Ищутся только файлы с текстом: сканы, фото и DWG не читаются, поэтому «не нашлось» не значит «нет».
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import type { MailContext, Send } from './mailbox.ts'
import { read } from './model.ts'
import { best, excerptOf, type Passage, passagesOf, rankDocs, scores, wantsList, wantsSummary, wordsAsked } from './passages.ts'
import type { Lang } from './prompt.ts'
import { answerFrom, askDocument, briefDocument, ROOM_ASK } from './reading.ts'

type Json = Record<string, unknown>
export type DocsContext = Pick<MailContext, 'name' | 'today' | 'lang' | 'signal'> & { db: SupabaseClient; project: string | null }
interface Doc { id: string; version_id: string; document: string; code: string | null; revision: string; version_status: string; excerpt: string; link: string; named?: number }

const LISTED = 10
const MAX_CHARS = 600_000

const SAY = {
  project: { ru: 'Откройте проект, о документах которого спрашиваете, или назовите его в вопросе.', ka: 'გახსენით პროექტი, რომლის დოკუმენტებზეც კითხულობთ, ან მიუთითეთ კითხვაში.', en: 'Open the project whose documents you mean, or name it in the question.' },
  denied: { ru: 'Документы этого проекта вам не открыты.', ka: 'ამ პროექტის დოკუმენტებზე წვდომა არ გაქვთ.', en: 'You have no access to the documents of this project.' },
  none: { ru: 'В документах проекта этого не нашлось. Сканы и чертежи DWG помощник не читает.', ka: 'პროექტის დოკუმენტებში ეს ვერ მოიძებნა. სკანებსა და DWG ნახაზებს ასისტენტი არ კითხულობს.', en: 'Nothing about this was found in the project documents. The assistant does not read scans and DWG drawings.' },
  silent: { ru: 'Точного ответа в документах не нашлось. Вот где встречаются эти слова.', ka: 'ზუსტი პასუხი დოკუმენტებში ვერ მოიძებნა. აი სად გვხვდება ეს სიტყვები.', en: 'The documents do not give an exact answer. Here is where these words appear.' },
  here: { ru: 'В этом документе такого нет.', ka: 'ამ დოკუმენტში ეს არ წერია.', en: 'This document does not say that.' },
  unread: { ru: 'Текст этого файла прочитать нельзя: это скан, фото или чертёж.', ka: 'ამ ფაილის ტექსტის წაკითხვა შეუძლებელია: ეს სკანი, ფოტო ან ნახაზია.', en: 'The text of this file cannot be read: it is a scan, a photo or a drawing.' },
  approval: { ru: 'Это только слова документа: согласован ли материал, проверьте отдельно.', ka: 'ეს მხოლოდ დოკუმენტის სიტყვებია: მასალის შეთანხმება ცალკე შეამოწმეთ.', en: 'These are only the words of the document: check separately whether the material is approved.' },
} satisfies Record<string, Record<Lang, string>>
const found = (n: number, lang: Lang) => ({ ru: `Нашлось документов: ${n}.`, ka: `ნაპოვნია დოკუმენტი: ${n}.`, en: `Documents found: ${n}.` })[lang]

const APPROVED = /утвержд|согласован|одобрен|დამტკიც|შეთანხმებულ|approved|approval/iu

const STRINGS = { type: 'array', maxItems: 4, items: { type: 'string' } }
/** Слова для поиска на трёх языках: вопрос по-русски, а стандарт по-английски */
async function wordsFor(ctx: DocsContext, question: string): Promise<{ en: string[]; ru: string[]; ka: string[] }> {
  const out = (await read(
    [
      { role: 'system', content: 'Somebody looks for an answer in construction documents that may be in English, Russian or Georgian. Do not answer. Write the subject of the question as search words: en - up to 4 single English words, ru - up to 4 single Russian words, ka - up to 4 single Georgian words. Only words of the subject itself with the usual construction terms, the most specific first. Do not write general words such as document, project, standard, requirement.' },
      { role: 'user', content: question },
    ],
    { type: 'object', required: ['en', 'ru', 'ka'], properties: { en: STRINGS, ru: STRINGS, ka: STRINGS } }, 160, ctx.signal,
  )) as Record<string, unknown> | null
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((w): w is string => typeof w === 'string') : []).flatMap((w) => w.split(/[^\p{L}\d]+/u)).filter((w) => w.length > 1).slice(0, 6)
  return { en: list(out?.en), ru: list(out?.ru), ka: list(out?.ka) }
}

type Search = { docs: Doc[] } | { denied: true }

/** Полнотекстовый поиск базы и названия документов. Слова через «or»: база сама ставит выше документ, где их больше */
async function search(ctx: DocsContext, words: string[]): Promise<Search> {
  const { db, project } = ctx
  const query = [...new Set(words)].filter((w) => !/^(?:or|and|not)$/i.test(w)).join(' or ')
  const text = query.length < 3 ? null : await db.rpc('assistant_tool', { p_tool: 'search_documents', p_args: { project, query } })
  if (text?.error?.code === '42501') return { denied: true }
  if (text?.error) throw new Error(`search_documents: ${text.error.code}`)
  const docs = ((text?.data as { items?: Doc[] } | null)?.items ?? []).map((d) => ({ ...d, id: d.link.split('/').at(-1)! }))
  // в чертеже или скане слов нет, но название может подойти
  const stems = words.filter((w) => w.length > 3).map((w) => w.slice(0, Math.max(4, w.length - 2)).replace(/[%_,()\\*.]/g, ''))
  if (stems.length > 0) {
    const { data } = await db.from('documents').select('id, title, code, current_version_id, projects!inner(code), document_versions!document_versions_document_id_fkey(id, revision, status)')
      .eq('projects.code', project).is('deleted_at', null).or(stems.map((s) => `title.ilike.%${s}%`).join(',')).limit(10)
    // сколько слов вопроса в названии: два вернее, чем слова где-то в тексте
    const score = (title: string) => Math.min(2, stems.filter((s) => title.toLowerCase().includes(s.toLowerCase())).length)
    const named = (data ?? []).filter((d) => !docs.some((x) => x.id === d.id)).map((d) => {
      const versions = d.document_versions as unknown as { id: string; revision: string; status: string }[]
      const v = versions.find((x) => x.id === d.current_version_id) ?? versions[0]
      return { id: String(d.id), version_id: v?.id ?? '', document: String(d.title), code: d.code as string | null, revision: v?.revision ?? '', version_status: v?.status ?? '', excerpt: '', link: `/projects/${project}/document/${d.id}` }
    })
    docs.push(...named)
    for (const d of docs) d.named = score(d.document)
  }
  // один и тот же файл нередко загружен несколько раз
  const seen = new Set<string>()
  return { docs: docs.filter((d) => (seen.has(d.document) ? false : seen.add(d.document))) }
}

async function textsOf(db: SupabaseClient, versions: string[]): Promise<Map<string, string>> {
  const { data: files } = await db.from('document_versions').select('id, file_id').in('id', versions)
  if (!files?.length) return new Map()
  const { data } = await db.from('file_texts').select('file_id, text').in('file_id', files.map((f) => f.file_id)).eq('status', 'done')
  const byFile = new Map((data ?? []).map((t) => [t.file_id, String(t.text ?? '').slice(0, MAX_CHARS).replace(/\.{4,}/g, ' … ')]))
  return new Map(files.filter((f) => byFile.get(f.file_id)).map((f) => [f.id, byFile.get(f.file_id)!]))
}

/** Документ, открытый на экране, или документ прошлого ответа */
async function openDoc(ctx: DocsContext, id: string): Promise<Doc | null> {
  const { data: d } = await ctx.db.from('documents').select('id, title, code, current_version_id, projects!inner(code), document_versions!document_versions_document_id_fkey(id, revision, status, version_no)').eq('id', id).is('deleted_at', null).maybeSingle()
  if (!d) return null
  const versions = (d.document_versions as unknown as { id: string; revision: string; status: string; version_no: number }[]).sort((a, b) => b.version_no - a.version_no)
  const v = versions.find((x) => x.id === d.current_version_id) ?? versions[0]
  if (!v) return null
  return { id, version_id: v.id, document: String(d.title), code: d.code as string | null, revision: v.revision, version_status: v.status, excerpt: '', link: `/projects/${(d.projects as unknown as { code: string }).code}/document/${id}` }
}

const sourceOf = (d: Doc) => ({ name: d.document, revision: d.revision, link: d.link, page: null })
const memoOf = (d: Doc | null) => (d ? `documents: ${d.id}` : 'documents: a list is shown')
const card = (send: Send, query: string, docs: Doc[], main: Doc | null) =>
  send('card', { tool: 'documents', args: { query }, data: { total: docs.length, items: [...(main ? [main] : []), ...docs.filter((d) => d !== main)].slice(0, LISTED) } })

/** Вопрос об одном документе или его пересказ; from — с какой части продолжить */
async function oneDocument(ctx: DocsContext, question: string, doc: Doc, brief: boolean, from: number, send: Send): Promise<void> {
  const text = (await textsOf(ctx.db, [doc.version_id])).get(doc.version_id)
  const show = () => send('card', { tool: 'document', args: {}, data: { ...doc, readable: !!text } })
  if (!text) {
    show()
    return send('answer', { text: SAY.unread[ctx.lang], grounded: true, memo: memoOf(doc) })
  }
  send('step', { stage: 'read', tool: 'document_text' })
  const list = passagesOf([text], 0, false)
  if (brief) {
    show()
    const { part, parts } = await briefDocument(ctx, doc.document, list, from, send)
    send('portion', { part, parts })
    return send('answer', { text: '', grounded: true, memo: memoOf(doc) })
  }
  const got = await askDocument(ctx, question, doc.document, list)
  show()
  if (!got) return send('answer', { text: SAY.here[ctx.lang], grounded: true, memo: memoOf(doc) })
  send('answer', { text: withNote(ctx, question, got.answer), check: got.check, quote: got.quote, source: sourceOf(doc), grounded: true, memo: memoOf(doc) })
}
const withNote = (ctx: DocsContext, question: string, answer: string) => (APPROVED.test(question) ? `${answer} ${SAY.approval[ctx.lang]}` : answer)

/** open — документ, о котором спрашивают прямо («этот документ», продолжение разговора, «Читать дальше») */
export async function answerDocuments(ctx: DocsContext, question: string, open: string | null, from: number, send: Send, used: string[]): Promise<void> {
  const { lang } = ctx
  const say = (text: string) => send('answer', { text, grounded: true, memo: memoOf(null) })
  used.push('search_documents')
  if (open) {
    send('step', { stage: 'read', tool: 'document_text' })
    const doc = await openDoc(ctx, open)
    if (doc) return await oneDocument(ctx, question, doc, from > 0 || wantsSummary(question), from, send)
  }
  if (!ctx.project) return say(SAY.project[lang])
  send('step', { stage: 'read', tool: 'search_documents' })
  const w = await wordsFor(ctx, question)
  if (Deno.env.get('ASSISTANT_DEBUG') === '1') console.log(JSON.stringify(w))
  // слова вопроса — как есть: марка или номер могут стоять в документе именно так
  const own = wordsAsked(question, [])
  const all = [...w.en, ...w.ru, ...w.ka, ...own]
  const got = await search(ctx, all)
  if ('denied' in got) return say(SAY.denied[lang])
  // база нашла всё, где есть хоть одно слово; порядок решает лучшее место: «Rotana» стоит в каждом стандарте, а «насос» в одном
  const hints = [...w.en, ...w.ru, ...w.ka]
  const asked = wordsAsked(question, hints)
  const texts = await textsOf(ctx.db, got.docs.map((d) => d.version_id).filter(Boolean))
  const list: Passage[] = got.docs.flatMap((d, i) => passagesOf([texts.get(d.version_id) ?? ''], i, false))
  const score = scores(list, asked)
  const ranked = rankDocs(list, score)
  const titled = got.docs.map((d, i) => ({ d, i })).filter(({ d, i }) => d.named && !ranked.some((r) => r.doc === i)).map(({ d }) => d)
  const docs = [...titled.filter((d) => d.named === 2), ...ranked.map((r) => ({ ...got.docs[r.doc], excerpt: excerptOf(r.text, asked) })).sort((a, b) => (b.named === 2 ? 1 : 0) - (a.named === 2 ? 1 : 0)), ...titled.filter((d) => d.named !== 2)]
  const label = (w[lang].length > 0 ? w[lang] : own).join(' ')
  if (docs.length === 0) {
    card(send, label, [], null)
    return say(SAY.none[lang])
  }
  if (wantsSummary(question)) return await oneDocument(ctx, question, docs[0], true, 0, send)
  if (wantsList(question)) {
    card(send, label, docs, null)
    return say(found(docs.length, lang))
  }
  ctx.signal.throwIfAborted()
  send('step', { stage: 'read', tool: 'document_text' })
  const answer = list.length > 0 ? await answerFrom(ctx, question, got.docs.map((d) => d.document), best(list, asked, ROOM_ASK, score), hints) : null
  const main = answer ? (docs.find((d) => d.id === got.docs[answer.doc].id) ?? got.docs[answer.doc]) : null
  card(send, label, docs, main)
  if (!answer || !main) return say(SAY.silent[lang])
  send('answer', { text: withNote(ctx, question, answer.answer), check: answer.check, quote: answer.quote, source: sourceOf(main), grounded: true, memo: memoOf(main) })
}
