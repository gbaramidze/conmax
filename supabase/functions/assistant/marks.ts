// Даты и суммы письма находит код, а не модель: маленькая модель их путает («доставка 29-го» вместо 30-го).
// Модель только подписывает каждую найденную словами, а человек может раскрыть строку и увидеть предложение из письма.
import { DATE_EN, DATE_ISO, DATE_NUM, DATE_WORD, month, nearestYear } from './facts.ts'
import type { Lang } from './prompt.ts'

/** value — дата или сумма для показа, quote — предложение письма, где она стоит */
export interface Mark { value: string; quote: string }

const two = (n: string | number) => String(n).padStart(2, '0')
const TIME_AFTER = /^(?:[^\p{L}\d\n]|(?:г|года|в|к|на|с|до|at|by|from|before|წ|წელს)(?!\p{L})){0,10}([01]?\d|2[0-3])[:.]([0-5]\d)(?!\d|\.\d|\s*(?:₾|GEL|%|м))/iu
const WEEKDAYS: [RegExp, Record<Lang, string>][] = [
  [/(?<!\p{L})(?:понедельник\p{L}*|monday|ორშაბათ\p{L}*)/giu, { ru: 'понедельник', ka: 'ორშაბათი', en: 'Monday' }],
  [/(?<!\p{L})(?:вторник\p{L}*|tuesday|სამშაბათ\p{L}*)/giu, { ru: 'вторник', ka: 'სამშაბათი', en: 'Tuesday' }],
  [/(?<!\p{L})(?:сред[ыеу]|среда|wednesday|ოთხშაბათ\p{L}*)(?!\p{L})/giu, { ru: 'среда', ka: 'ოთხშაბათი', en: 'Wednesday' }],
  [/(?<!\p{L})(?:четверг\p{L}*|thursday|ხუთშაბათ\p{L}*)/giu, { ru: 'четверг', ka: 'ხუთშაბათი', en: 'Thursday' }],
  [/(?<!\p{L})(?:пятниц\p{L}*|friday|პარასკევ\p{L}*)/giu, { ru: 'пятница', ka: 'პარასკევი', en: 'Friday' }],
  [/(?<!\p{L})(?:суббот\p{L}*|saturday|შაბათ\p{L}*)/giu, { ru: 'суббота', ka: 'შაბათი', en: 'Saturday' }],
  [/(?<!\p{L})(?:воскресень\p{L}*|sunday|კვირადღე\p{L}*|კვირას)(?!\p{L})/giu, { ru: 'воскресенье', ka: 'კვირა', en: 'Sunday' }],
]
const RELATIVE: [RegExp, number][] = [
  [/(?<!\p{L})(?:сегодня|today|დღეს|დღევანდელ\p{L}*)(?!\p{L})/giu, 0],
  [/(?<!\p{L})(?<!after )(?:завтра|завтрашн\p{L}*|tomorrow|ხვალ\p{L}*)(?!\p{L})/giu, 1],
  [/(?<!\p{L})(?:послезавтра|(?:the )?day after tomorrow|ზეგ\p{L}*)(?!\p{L})/giu, 2],
]
/** Шапка цитаты прошлого письма: её дата — не срок */
const HEADER = /^(?:>|\s)*(?:from|sent|date|to|subject|от|отправлено|дата|кому|тема|გამომგზავნი|გაგზავნილია|თარიღი)\s*:|(?:wrote|написала?|пишет|წერდა|დაწერა)\s*:?\s*$/iu

/** Предложение или строка таблицы вокруг места в тексте */
export function sentenceAt(text: string, index: number): string {
  const from = text.lastIndexOf('\n', index - 1) + 1
  const end = text.indexOf('\n', index)
  const row = text.slice(from, end < 0 ? text.length : end)
  let start = 0
  let stop = row.length
  for (const m of row.matchAll(/[.!?;]\s+(?=[\p{Lu}ა-ჿ«"“„])/gu)) {
    const edge = m.index! + m[0].length
    if (edge <= index - from) start = edge
    else {
      stop = m.index! + 1
      break
    }
  }
  const s = row.slice(start, stop).trim()
  if (s.length <= 240) return s
  const at = Math.max(0, index - from - start - 100)
  return `${at > 0 ? '…' : ''}${s.slice(at, at + 220).trim()}…`
}

/** Даты письма по порядку, без повторов; received — дата письма ГГГГ-ММ-ДД */
export function datesOf(text: string, received: string, lang: Lang): Mark[] {
  const found: { index: number; end: number; value: string }[] = []
  const free = (index: number, end: number) => !found.some((f) => index < f.end && end > f.index)
  const add = (index: number, length: number, value: string) => {
    if (!free(index, index + length)) return
    const time = TIME_AFTER.exec(text.slice(index + length, index + length + 24))
    found.push({ index, end: index + length + (time?.[0].length ?? 0), value: time ? `${value}, ${two(time[1])}:${time[2]}` : value })
  }
  const day = (m: RegExpMatchArray, d: string, mo: string | number | undefined, y?: string, first?: string) => {
    if (!mo || Number(d) < 1 || Number(d) > 31 || Number(mo) < 1 || Number(mo) > 12) return
    const full = y ? (y.length === 2 ? `20${y}` : y) : String(nearestYear(d, mo, received))
    add(m.index!, m[0].trimEnd().length, `${first ? `${two(first)}–` : ''}${two(d)}.${two(mo)}.${full}`)
  }
  for (const m of text.matchAll(DATE_ISO)) day(m, m[3], m[2], m[1])
  // «10–15 января», «с 10 по 15 января»
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})\s*(?:[-–—]|по|to|until)\s*(\d{1,2})\s+(\p{L}{3,})(?:,?\s+(\d{4}))?/giu)) day(m, m[2], month(m[3]), m[4], m[1])
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/g)) Number(m[2]) > 12 ? day(m, m[2], m[1], m[3]) : day(m, m[1], m[2], m[3])
  for (const m of text.matchAll(DATE_NUM)) {
    // «05.01» без года — дата только после предлога: иначе это размер или пункт договора
    if (!m[3] && (m[2].length < 2 || !/(?<!\p{L})(?:до|к|с|по|на|от|by|until|on|before|from)\s*$/iu.test(text.slice(0, m.index)))) continue
    day(m, m[1], m[2], m[3])
  }
  for (const m of text.matchAll(DATE_WORD)) day(m, m[1], month(m[2]), m[3])
  for (const m of text.matchAll(DATE_EN)) day(m, m[2], month(m[1]), m[3])
  for (const [re, days] of [...RELATIVE].reverse())
    for (const m of text.matchAll(re)) add(m.index!, m[0].length, new Date(Date.parse(`${received}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10).split('-').reverse().join('.'))
  for (const [re, name] of WEEKDAYS) for (const m of text.matchAll(re)) add(m.index!, m[0].length, name[lang])
  return unique(found, text)
}

const AMOUNT = "\\d{1,3}(?:[ .,'’\\u00a0\\u202f]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?"
const CURRENCY = '(?:₾|GEL|лари|ლარ\\p{L}*|\\$|USD|долл\\p{L}*|დოლარ\\p{L}*|€|EUR|евро|ევრო\\p{L}*|₽|RUB|руб\\p{L}*\\.?)'
const SUMS = [
  new RegExp(`(?<![\\p{L}\\d.,])(?:${AMOUNT})\\s*(?:(?:тыс|млн|mln|ათას\\p{L}*|მლნ)\\.?\\s*|k\\s*)?${CURRENCY}(?!\\p{L})`, 'giu'),
  new RegExp(`(?<!\\p{L})(?:₾|GEL|\\$|USD|€|EUR|₽)\\s*(?:${AMOUNT})(?![\\d%])`, 'giu'),
]
/** «Итого: 4 650» без валюты — тоже сумма */
const TOTAL = new RegExp(`(?<!\\p{L})(?:сумма|итого|всего к оплате|к оплате|total|amount(?: due)?|თანხა|ჯამი|სულ)[^\\p{L}\\d\\n]{1,6}(${AMOUNT})(?![\\d%]|\\s*\\p{L})`, 'giu')

export function sumsOf(text: string): Mark[] {
  const found: { index: number; end: number; value: string }[] = []
  const add = (index: number, value: string) => {
    const end = index + value.length
    if (!found.some((f) => index < f.end && end > f.index)) found.push({ index, end, value: value.replace(/\s+/g, ' ').trim() })
  }
  for (const re of SUMS) for (const m of text.matchAll(re)) add(m.index!, m[0])
  for (const m of text.matchAll(TOTAL)) if (m[1].replace(/\D/g, '').length >= 3) add(m.index! + m[0].length - m[1].length, m[1])
  return unique(found, text)
}

function unique(found: { index: number; value: string }[], text: string): Mark[] {
  const seen = new Set<string>()
  const out: Mark[] = []
  for (const f of found.sort((a, b) => a.index - b.index)) {
    const from = text.lastIndexOf('\n', f.index - 1) + 1
    const end = text.indexOf('\n', f.index)
    if (seen.has(f.value) || HEADER.test(text.slice(from, end < 0 ? text.length : end))) continue
    const quote = sentenceAt(text, f.index)
    seen.add(f.value)
    out.push({ value: f.value, quote })
  }
  return out
}
