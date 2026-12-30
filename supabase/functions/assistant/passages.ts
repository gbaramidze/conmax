// Чтение документов, чистая часть: деление на места, отбор мест под вопрос, части для пересказа. Модель за раз читает страниц десять,
// поэтому для вопроса код выбирает из документа подходящие места, а не отдаёт начало. Запросы к модели — reading.ts.
import { weight } from './letters.ts'
import { fit, words } from './names.ts'
import { pieces } from './translate.ts'

/** doc — номер документа среди прочитанных, page — страница PDF; null — страниц у текста нет */
export interface Passage { doc: number; page: number | null; text: string }

/** Столько текста в одном месте: предложение с ответом и его окружение */
const SIZE = 400

/** paged = false — текст хранится сплошным, без страниц (документы проекта) */
export const passagesOf = (pages: string[], doc: number, paged = true): Passage[] =>
  pages.flatMap((p, i) => pieces(p, SIZE).map((x) => ({ doc, page: paged ? i + 1 : null, text: x.text.trim() }))).filter((p) => p.text)

const COMMON =
  /^(?:как|какой|какая|какие|какое|каких|каким|какую|сколько|когда|где|кто|что|чем|есть|нужн|долж|должен|должна|можно|этот|этом|этой|документ|файл|вложен|договор|письм|написан|сказан|указан|говорит|пишет|проект|для|или|при|про|над|под|the|what|which|when|where|who|how|does|this|that|are|for|and|with|about|say|says|document|file|attachment|რა|რომელ|როდის|სად|ვინ|რამდენ|არის|უნდა|დოკუმენტ|ფაილ|დანართ|შესახებ|წერია)/iu

/** Слова и числа вопроса вместе с подсказками модели (на языке документа) */
export const wordsAsked = (question: string, hints: string[]): string[] => [
  ...new Set([
    ...hints.flatMap((h) => h.split(/[^\p{L}\d]+/u)),
    ...question.split(/[^\p{L}\d]+/u).filter((w) => !COMMON.test(w)),
  ].map((w) => w.toLowerCase()).filter((w) => w.length > 2 || /\d/.test(w))),
]

/** Насколько каждое место подходит вопросу: редкое слово важнее частого, разные слова рядом важнее повторов одного */
export function scores(list: Passage[], asked: string[]): number[] {
  const terms = asked.map((w) => (/\d/.test(w) ? w : (words(w)[0] ?? null))).filter((t) => t !== null)
  // звучание каждого слова считаем один раз: в стандартах по сто страниц слова повторяются
  const known = new Map<string, boolean[]>()
  const hit = (word: string) => {
    let got = known.get(word)
    if (!got) {
      const own = /\d/.test(word) ? null : words(word)[0]
      known.set(word, (got = terms.map((t) => (typeof t === 'string' ? t === word : !!own && fit(t, own)))))
    }
    return got
  }
  const counts = list.map((p) => {
    const n = terms.map(() => 0)
    for (const w of p.text.toLowerCase().split(/[^\p{L}\d]+/u)) if (w.length > 1 || /\d/.test(w)) hit(w).forEach((yes, i) => yes && n[i]++)
    return n
  })
  const rare = terms.map((_, i) => Math.log(1 + list.length / (1 + counts.filter((c) => c[i] > 0).length)))
  return counts.map((c) => c.reduce((s, n, i) => s + (n > 0 ? rare[i] * (1 + Math.log(n)) : 0), 0) * Math.sqrt(c.filter((n) => n > 0).length))
}

/** Места, лучше всего подходящие вопросу, пока хватает места; порядок — как в документе. Короткий текст отдаётся целиком */
export function best(list: Passage[], asked: string[], room: number, score = scores(list, asked)): Passage[] {
  if (weight(list.map((p) => p.text).join('\n')) <= room) return list
  const taken = new Set<number>()
  let left = room
  for (const i of [...score.keys()].filter((i) => score[i] > 0).sort((a, b) => score[b] - score[a] || a - b)) {
    const w = weight(list[i].text) + 1
    if (w > left) continue
    taken.add(i)
    left -= w
    if (left < 60) break
  }
  return list.filter((_, i) => taken.has(i))
}

/** Документы по лучшему месту в них: номер документа и само место. Случайные совпадения отбрасываем */
export function rankDocs(list: Passage[], score: number[]): { doc: number; text: string }[] {
  const top = new Map<number, number>()
  score.forEach((s, i) => {
    if (s > 0 && s > (score[top.get(list[i].doc) ?? -1] ?? 0)) top.set(list[i].doc, i)
  })
  const sorted = [...top].sort((a, b) => score[b[1]] - score[a[1]])
  return sorted.filter(([, i]) => score[i] >= 0.45 * score[sorted[0][1]]).map(([doc, i]) => ({ doc, text: list[i].text }))
}

/** Кусок места вокруг первого найденного слова — для списка документов */
export function excerptOf(text: string, asked: string[], size = 170): string {
  const s = text.replace(/\s+/g, ' ')
  const at = Math.max(0, Math.min(...asked.map((w) => s.toLowerCase().indexOf(w.toLowerCase().slice(0, Math.max(3, w.length - 2)))).filter((i) => i >= 0), s.length) - 60)
  const from = at === 0 || at >= s.length ? 0 : s.indexOf(' ', at) + 1
  const part = s.slice(from, from + size)
  return `${from > 0 ? '… ' : ''}${from + size < s.length ? `${part.replace(/\s+\S*$/, '')} …` : part}`
}

/** Части документа по порядку, каждая помещается в модель */
export function portions(list: Passage[], room: number): Passage[][] {
  const out: Passage[][] = []
  let left = 0
  for (const p of list) {
    const w = weight(p.text) + 1
    if (out.length === 0 || w > left) {
      out.push([])
      left = room
    }
    out.at(-1)!.push(p)
    left -= w
  }
  return out
}

/** Скан: страницы есть, а букв на них почти нет */
export const scanned = (pages: string[]) => (pages.join('').match(/\p{L}/gu)?.length ?? 0) < Math.max(20, pages.length * 15)

/** Вопрос о вложении письма */
export const aboutFiles = (question: string) =>
  /вложен|прикрепл|приложен\p{L}* (?:файл|документ|к письм)|(?<!\p{L})(?:файл|пдф|pdf|word|excel|эксел)|დანართ|მიმაგრებულ|ფაილ|attach|(?<!\p{L})files?(?!\p{L})/iu.test(question)

const DOCS =
  /спецификаци|стандарт|техническ\p{L}* (?:задани|услови|требовани)|(?<!\p{L})(?:тз|ту|снип|гост)(?!\p{L})|регламент|инструкци\p{L}*|паспорт\p{L}* издели|сертификат|(?:в|по|из|среди) документ(?:ах|ам|ов|е)(?!\p{L})|документ(?:ы|а|ов)?(?!\p{L})|договор|контракт(?!ор)|სპეციფიკაცი|სტანდარტ|დოკუმენტ(?!აცი)|ხელშეკრულებ|ტექნიკურ\p{L}* (?:დავალებ|პირობ|მოთხოვნ)|ინსტრუქცი|სერტიფიკატ|specification|standards?(?!\p{L})|(?<!\p{L})documents?(?!\p{L})|contract(?!or)|manual|certificate|datasheet/iu
const ASKS_TEXT =
  /(?:что|как\p{L}*|сколько|где|есть ли|найди|найти|покажи|требу|должн|сказано|написано|указан|говорит|о ч[её]м|кратко|რა|რომელ|სად|იპოვე|მოძებნ|წერია|ითხოვ|მოითხოვ|what|which|where|how|find|show|say|require|is there|summar)/iu
/** Слова о работе людей: «задача „Подписать договор“», «кто занимается документацией» — не вопрос о тексте документа */
const NOT_DOCS = /задач|задани[ея] (?:у|на)|совещани|заметк|заявк|просроч|(?<!\p{L})(?:кто|мне|мои|моя|у меня)(?!\p{L})|დავალებ|თათბირ|შენიშვნ|ვადაგადაც|(?<!\p{L})(?:ვინ|ჩემი|მე)(?!\p{L})|(?<!\p{L})(?:tasks?|meetings?|notes?|overdue|who|my|me)(?!\p{L})/iu
/** Вопрос точно о тексте документов проекта: тогда модель не выбирает инструмент */
export const aboutDocs = (question: string) => DOCS.test(question) && ASKS_TEXT.test(question) && !NOT_DOCS.test(question)

/** «Найди спецификацию на двери», «какие документы есть по лифтам» — нужен сам документ, а не ответ из него */
export const wantsList = (question: string) =>
  /(?<!\p{L})(?:найди|найти|поищи|покажи|открой|где лежит|где найти)|как(?:ие|ой) (?:у нас )?(?:есть )?(?:документ|файл|договор)|есть ли (?:у нас )?(?:\p{L}+ )?(?:документ|файл|договор|контракт|сертификат|паспорт|спецификаци)|(?:იპოვ|მოძებნ|მაჩვენ)|(?:რა|რომელი) (?:დოკუმენტ|ფაილ)|(?<!\p{L})(?:find|show|open|which documents?|what documents?|is there an? \p{L}+)(?!\p{L})/iu.test(question)

/** Нужен пересказ всего документа, а не ответ из него: «что в стандарте сказано о кабеле» — вопрос */
export const wantsSummary = (question: string) =>
  /кратк|переска|(?:о ч[её]м|про что) (?!(?:говорит|сказано|идёт|идет))|главное (?:в|из)|содержани|что (?:в|за) (?:это[мт]\p{L}* )?(?:файл|документ|вложени)\p{L}*\s*\??$|მოკლედ|რაზეა|შინაარს|რა წერია (?:ამ )?(?:დოკუმენტ|ფაილ|დანართ)\p{L}*\s*\??$|summar|(?<!\p{L})gist|what(?:'s| is) (?:this|the|in)(?: \p{L}+){1,3}(?: about)?\s*\??$/iu.test(question.trim())

/** «Этот документ» — тот, что открыт на экране */
export const aboutOpenDoc = (question: string) =>
  /(?<!\p{L})(?:эт(?:от|ого|ому|им|ом)|открыт\p{L}*|в) (?:документ|файл|договор|стандарт)(?:е|а|у|ом)?(?!\p{L})|(?:ეს|ამ|გახსნილ\p{L}*) (?:დოკუმენტ|ფაილ)|(?:this|the open|opened) (?:document|file|contract|standard)|(?<!\p{L})(?:здесь|тут|აქ|here)(?!\p{L})/iu.test(question)
