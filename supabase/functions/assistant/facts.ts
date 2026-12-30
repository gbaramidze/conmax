// Сверка фразы модели с данными (ADR-008): номера, даты, время, числа и текст в кавычках должны быть в том, что вернул CONMAX.
// Не сошлось — фраза человеку не показывается, остаётся карточка. Числа прописью («три») не проверяются.

const MONTHS: [RegExp, number][] = [
  [/^(янв|იანვ|jan)/, 1], [/^(фев|თებ|feb)/, 2], [/^(мар|მარ|mar)/, 3], [/^(апр|აპრ|apr)/, 4], [/^(ма[йя]|მაი|may)/, 5], [/^(июн|ივნ|jun)/, 6],
  [/^(июл|ივლ|jul)/, 7], [/^(авг|აგვ|aug)/, 8], [/^(сен|სექ|sep)/, 9], [/^(окт|ოქტ|oct)/, 10], [/^(ноя|ნოე|nov)/, 11], [/^(дек|დეკ|dec)/, 12],
]
export const month = (word: string) => MONTHS.find(([re]) => re.test(word.toLowerCase()))?.[1]

export const DATE_ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/g
export const DATE_NUM = /(?<![\d.])(\d{1,2})\.(\d{1,2})(?:\.(\d{4}|\d{2}))?(?![\d.]*\d)/g
export const DATE_WORD = /(?<!\d)(\d{1,2})(?:-?(?:го|е|ს|th|st|nd|rd))?\s+(?:of\s+)?(\p{L}{3,})(?:,?\s+(\d{4}))?/gu
export const DATE_EN = /(\p{L}{3,})\s+(\d{1,2})(?:th|st|nd|rd)?(?:,?\s+(\d{4}))?(?!\d)/gu
const TIME = /(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/g
const KEY = /\b[A-Z][A-Z0-9]{0,11}(?:-[A-Z]{1,5})?-\d+\b/g
const NUMBER = /\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)?/g
// Номер места в любом падеже: «на 5 этаже», «მე-5 სართულზე», «room 501»
const PLACE = '(?:этаж|корпус|секци|номер|помещен|комнат|зон|сართ|სართულ|კორპუს|სექცი|ოთახ|ნომ|ზონ|floor|building|section|room|zone)'
const PLACE_NO = new RegExp(`(?:მე-)?(\\d+)(?:-?(?:й|м|го|ом|ый|th|st|nd|rd|ე))?\\s*${PLACE}\\p{L}*|${PLACE}\\p{L}*\\s*(?:№\\s*)?(?:მე-)?(\\d+)`, 'giu')

const MIXED = /\p{Script=Latin}\p{Script=Cyrillic}|\p{Script=Cyrillic}\p{Script=Latin}|\p{Script=Georgian}\p{Script=Cyrillic}|\p{Script=Cyrillic}\p{Script=Georgian}/u
const pad = (n: string | number) => String(Number(n))
const year = (y: string) => (y.length === 2 ? `20${y}` : y)
const parse = (n: string) => Number(n.replace(/[ \u00a0\u202f]/g, '').replace(',', '.'))
const plain = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[\s\u00a0]+/g, ' ').replace(/^[\s.,…]+|[\s.,…]+$/g, '')

/** Год к дате без года: ближайший к письму, скорее вперёд, чем назад («3 января» в письме от 28.12.2026 — это 2027) */
export function nearestYear(d: string, m: string | number, received: string): number {
  const base = Date.parse(`${received}T00:00:00Z`)
  const y = Number(received.slice(0, 4))
  return [y, y + 1, y - 1].find((x) => {
    const days = (Date.UTC(x, Number(m) - 1, Number(d)) - base) / 86_400_000
    return days >= -90 && days < 275
  }) ?? y
}

/**
 * Письмо как источник для сверки пересказа: сам текст, номера в нём, даты с достроенным годом и суммы без разделителей
 * («12,500.00» в письме и «12 500» в пересказе — одно и то же). received — дата письма ГГГГ-ММ-ДД.
 */
export function letterFacts(text: string, received: string): string[] {
  const out = [text, ...(text.match(KEY) ?? [])]
  const day = (d: string, m: string | number, y?: string) => {
    if (Number(d) >= 1 && Number(d) <= 31 && Number(m) >= 1 && Number(m) <= 12) out.push(`${d}.${m}.${y ? year(y) : nearestYear(d, m, received)}`)
  }
  for (const m of text.matchAll(DATE_ISO)) day(m[3], m[2], m[1])
  for (const m of text.matchAll(DATE_NUM)) day(m[1], m[2], m[3])
  // 12/28/2026 — американская запись, 28/12/2026 — наша; «03/04/2026» читаем по-нашему
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/g)) Number(m[2]) > 12 ? day(m[2], m[1], m[3]) : day(m[1], m[2], m[3])
  for (const m of text.matchAll(DATE_WORD)) if (month(m[2])) day(m[1], month(m[2])!, m[3])
  for (const m of text.matchAll(DATE_EN)) if (month(m[1])) day(m[2], month(m[1])!, m[3])
  for (const m of text.matchAll(/(?<!\d)\d{1,3}(?:[ .,'’\u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?(?!\d)/g)) {
    const [, whole, cents] = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(m[0])!
    out.push(`${whole.replace(/\D/g, '')}${cents ? `.${cents}` : ''}`)
  }
  return out
}

/** Текст без дат, от даты остаётся год: «привезём 12.01.2027» — не двенадцать штук */
function withoutDates(text: string): string {
  const real = (d: string, m: string | number | undefined) => !!m && Number(d) >= 1 && Number(d) <= 31 && Number(m) >= 1 && Number(m) <= 12
  return text
    .replace(DATE_ISO, (_, y) => ` ${y} `)
    .replace(/(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/g, (s, a, b, y) => (real(a, b) || real(b, a) ? ` ${year(y)} ` : s))
    .replace(DATE_NUM, (s, d, m, y) => (real(d, m) && (y || m.length === 2) ? ` ${y ? year(y) : ''} ` : s))
    .replace(DATE_WORD, (s, d, w, y) => (real(d, month(w)) ? ` ${w} ${y ?? ''} ` : s))
    .replace(DATE_EN, (s, w, d, y) => (real(d, month(w)) ? ` ${w} ${y ?? ''} ` : s))
}

class Facts {
  texts: string[] = []
  tokens = new Set<string>() // числа внутри текстов: номера этажей, осей
  numbers: number[] = []
  days = new Set<string>() // «29.12»
  dates = new Set<string>() // «29.12.2026»
  times = new Set<string>()

  add(value: unknown): void {
    if (typeof value === 'number') this.numbers.push(value)
    else if (typeof value === 'string') this.text(value)
    else if (Array.isArray(value)) {
      this.numbers.push(value.length)
      for (const v of value) this.add(v)
    } else if (value && typeof value === 'object') for (const v of Object.values(value)) this.add(v)
  }

  /** Слова самого человека и прошлые ответы: их числа повторять можно */
  said(text: string): void {
    this.text(text)
    for (const m of withoutDates(text).matchAll(NUMBER)) this.numbers.push(parse(m[0]))
  }

  private day(d: string, m: string | number, y?: string): void {
    this.days.add(`${pad(d)}.${pad(m)}`)
    if (y) this.dates.add(`${pad(d)}.${pad(m)}.${year(y)}`)
  }

  private text(s: string): void {
    this.texts.push(s)
    for (const m of s.matchAll(DATE_ISO)) this.day(m[3], m[2], m[1])
    for (const m of s.matchAll(DATE_NUM)) this.day(m[1], m[2], m[3])
    for (const m of s.matchAll(DATE_WORD)) if (month(m[2])) this.day(m[1], month(m[2])!, m[3])
    for (const m of s.matchAll(TIME)) this.times.add(`${pad(m[1])}:${m[2]}`)
    for (const m of s.matchAll(/\d+/g)) this.tokens.add(pad(m[0]))
  }

  hasDate(d: string, m: string | number, y?: string): boolean {
    return y ? this.dates.has(`${pad(d)}.${pad(m)}.${year(y)}`) : this.days.has(`${pad(d)}.${pad(m)}`)
  }

  hasNumber(n: number): boolean {
    return this.numbers.some((x) => Math.abs(x - n) < 0.005 || Math.round(x) === n || Math.round(x * 10) / 10 === n)
  }
}

/** true — всё, что можно проверить во фразе, есть в данных. extra — вопрос человека и прошлые реплики. */
export function checkPhrase(text: string, sources: unknown[], extra: string[] = []): boolean {
  if (MIXED.test(text)) return false // «Dарья»: слово из букв двух алфавитов
  const facts = new Facts()
  for (const s of sources) facts.add(s)
  for (const s of extra) facts.said(s)

  let ok = true
  let rest = text.replace(/^\s*\d+[.)]\s+/gm, '')
  const take = (re: RegExp, valid: (m: RegExpMatchArray) => boolean | undefined) => {
    rest = rest.replace(re, (...a) => {
      // последние аргументы замены — позиция и вся строка, они не нужны
      const good = valid(a as unknown as RegExpMatchArray)
      if (good === undefined) return a[0] // не то, что искали: оставить дальше
      if (!good) ok = false
      return ' '
    })
  }

  // Названия, места и номера из данных целиком: числа внутри них — не количества
  const known = [...new Set(facts.texts.map((s) => s.trim()))]
    .filter((s) => s.length >= 3 && s.length <= 400 && /[\d«"“]/.test(s) && !/^[\d\s.:-]+$/.test(s))
    .sort((a, b) => b.length - a.length)
  for (const s of known) {
    const re = new RegExp(`(?<![\\p{L}\\d])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'giu')
    rest = rest.replace(re, ' ')
  }

  const quotes = facts.texts.map(plain)
  take(/[«“„"]([^«»“”„"]*)[»”“"]/g, (m) => {
    const q = plain(m[1])
    return q.length < 2 || quotes.some((t) => t.includes(q))
  })
  take(KEY, () => false) // настоящие номера уже убраны вместе с известными строками
  take(DATE_ISO, (m) => facts.hasDate(m[3], m[2], m[1]))
  take(DATE_NUM, (m) => (facts.hasDate(m[1], m[2], m[3]) ? true : m[3] ? false : undefined)) // «32.27» — не дата, разберём как число
  take(TIME, (m) => facts.times.has(`${pad(m[1])}:${m[2]}`))
  take(DATE_WORD, (m) => (month(m[2]) ? facts.hasDate(m[1], month(m[2])!, m[3]) : undefined))
  take(DATE_EN, (m) => (month(m[1]) ? facts.hasDate(m[2], month(m[1])!, m[3]) : undefined))
  take(PLACE_NO, (m) => facts.tokens.has(pad(m[1] ?? m[2])))
  take(NUMBER, (m) => facts.hasNumber(parse(m[0])))
  return ok
}

const MOST = /(?<!\p{L})(?:сам(?:ая|ый|ое|ые|ой|ую)|ближайш\p{L}*|важнейш\p{L}*|главн\p{L}*|ყველაზე|უახლოეს\p{L}*|უმნიშვნელოვანეს\p{L}*|oldest|nearest|next|latest|longest|most)(?!\p{L})/iu

/** Во фразе есть «самая старая», «ближайшая», а названа не та запись, которую выбрал код (compact.ts, mainRecord) */
export function wrongMain(text: string, items: Record<string, unknown>[], main: Record<string, unknown> | null): boolean {
  if (!MOST.test(text)) return false
  const said = plain(text)
  const named = (r: Record<string, unknown>) =>
    [r.key, r.title, r.name, r.company].some((v) => typeof v === 'string' && v.length > 3 && new RegExp(`(?<![\\p{L}\\d])${plain(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'u').test(said))
  if (main && named(main)) return false
  return items.some(named)
}

const STATES: [RegExp, (r: Record<string, unknown>) => boolean][] = [
  [/просроч|ვადაგადაც|overdue/i, (r) => r.overdue === true || Number(r.overdue_tasks) > 0],
  [/отста(?:ё|е|ю|в)|ჩამორჩ|behind schedule|(?<!\p{L})(?:late|delayed)(?!\p{L})/iu, (r) => r.late === true],
  [/заблокир|დაბლოკ|(?<!\p{L})blocked(?!\p{L})/iu, (r) => r.status_category === 'blocked'],
]

/** Фраза говорит «просрочено», «отстаёт» или «заблокировано», а в списке нет ни одной такой записи */
export function wrongState(text: string, items: Record<string, unknown>[]): boolean {
  const own = text.replace(/«[^»]*»/g, '') // слова в названиях — не утверждение
  return items.length > 0 && STATES.some(([word, is]) => word.test(own) && !items.some(is))
}
