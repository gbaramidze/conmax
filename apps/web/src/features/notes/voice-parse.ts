/**
 * Разбор надиктованной заметки: «მეორე სართულზე 2012 ნომერში გაბზარულია მოჭიმვა» →
 * место (помещение 2012 или этаж 2) и текст «გაბზარულია მოჭიმვა».
 * Без React и без перевода: на вход — распознанная строка, язык речи и места проекта.
 */

export type VoiceLang = 'ka' | 'en' | 'ru'

export interface VoicePlace {
  id: string
  kind: string
  code: string
  name: string
  path: string
}

export interface VoiceParse {
  /** Выбранное место или null, если место не названо или не определилось однозначно */
  locationId: string | null
  /** Описание без слов про место */
  text: string
  /** Названный номер помещения (как сказан) */
  room: string | null
  /** Названный этаж */
  floor: number | null
  /** Номер назван, но в проекте такого нет */
  roomNotFound: boolean
  /** Такой номер есть в нескольких корпусах или секциях, и текущее место не подсказывает, какой */
  roomAmbiguous: boolean
  /** Номер найден, но лежит на другом этаже: номер этажа, где он на самом деле */
  floorMismatch: number | null
  /** Этаж назван, но таких этажей несколько (разные корпуса) и выбрать не из чего */
  floorAmbiguous: boolean
  /**
   * Этаж и номер не сходятся («2 этаж, 2012 номер»): варианты на выбор, место само не ставится.
   * Первым — то, что подходит к названному этажу (номер 212 или сам этаж 2), последним — названный номер на своём этаже (2012, этаж 20).
   */
  choices: VoiceChoice[]
}

export interface VoiceChoice {
  id: string
  /** Номер помещения; null — вариант «сам этаж» */
  room: string | null
  floor: number | null
}

// ── порядковые числительные ──────────────────────────────────────────────

const KA_ORD: string[] = [
  '', 'პირველ', 'მეორე', 'მესამე', 'მეოთხე', 'მეხუთე', 'მეექვსე', 'მეშვიდე', 'მერვე', 'მეცხრე', 'მეათე',
  'მეთერთმეტე', 'მეთორმეტე', 'მეცამეტე', 'მეთოთხმეტე', 'მეთხუთმეტე', 'მეთექვსმეტე', 'მეჩვიდმეტე', 'მეთვრამეტე', 'მეცხრამეტე', 'მეოცე',
]
function kaOrdinals(): Map<string, number> {
  const m = new Map<string, number>()
  for (let n = 1; n <= 20; n++) m.set(KA_ORD[n], n)
  // 21–39: ოცდამეერთე, ოცდამეორე … ოცდამეათე, ოცდამეთერთმეტე …
  for (let n = 21; n <= 39; n++) m.set('ოცდა' + (n === 21 ? 'მეერთე' : KA_ORD[n - 20]), n)
  m.set('მეორმოცე', 40)
  return m
}

const EN_ORD_WORDS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth']
const EN_CARD_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
function enNumbers(): Map<string, number> {
  const m = new Map<string, number>()
  for (let n = 1; n <= 20; n++) {
    m.set(EN_ORD_WORDS[n], n)
    m.set(EN_CARD_WORDS[n], n)
  }
  m.set('ground', 1)
  for (let n = 21; n <= 29; n++) {
    m.set(`twenty-${EN_ORD_WORDS[n - 20]}`, n)
    m.set(`twenty ${EN_ORD_WORDS[n - 20]}`, n)
    m.set(`twenty-${EN_CARD_WORDS[n - 20]}`, n)
    m.set(`twenty ${EN_CARD_WORDS[n - 20]}`, n)
  }
  m.set('thirtieth', 30)
  m.set('thirty', 30)
  return m
}

// основы русских порядковых: «втор» → второй/втором/второго
const RU_ORD_STEMS = ['', 'перв', 'втор', 'трет', 'четв[её]рт', 'пят', 'шест', 'седьм', 'восьм', 'девят', 'десят',
  'одиннадцат', 'двенадцат', 'тринадцат', 'четырнадцат', 'пятнадцат', 'шестнадцат', 'семнадцат', 'восемнадцат', 'девятнадцат', 'двадцат']

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const alt = (words: Iterable<string>) => [...words].sort((a, b) => b.length - a.length).map(escape).join('|')

// граница слова для любого алфавита (\b в JS не понимает грузинский и кириллицу)
const B = '(?<![\\p{L}\\p{N}])'
const E = '(?![\\p{L}\\p{N}])'
// число с грузинским окончанием через дефис: «2012-ში», «2-ე»
const NUM = '(\\d{1,5})(?:-[\\p{L}]+)?'

interface Pattern {
  re: RegExp
  /** что в найденном: этаж, номер помещения */
  floor?: (m: RegExpExecArray) => number | null
  room?: (m: RegExpExecArray) => string | null
}

function patterns(lang: VoiceLang): { floor: Pattern[]; room: Pattern[] } {
  if (lang === 'ka') {
    const ord = kaOrdinals()
    const ordAlt = alt(ord.keys())
    const floorWord = 'სართულ[\\p{L}]*'
    const roomWord = '(?:ნომერ|ოთახ|ბინ|სათავსო|ოფის)[\\p{L}]*'
    return {
      floor: [
        // «მეორე სართულზე», «პირველ სართულზე», «ოცდამეორე სართული»
        { re: new RegExp(`${B}(${ordAlt})[\\p{L}]*\\s+${floorWord}`, 'giu'), floor: (m) => ord.get(m[1]) ?? null },
        // «2 სართულზე», «2-ე სართულზე»
        { re: new RegExp(`${B}${NUM}\\s+${floorWord}`, 'giu'), floor: (m) => Number(m[1]) },
        // «სართული 2»
        { re: new RegExp(`${B}${floorWord}\\s+${NUM}${E}`, 'giu'), floor: (m) => Number(m[1]) },
      ],
      room: [
        // «2012 ნომერში», «2012-ე ოთახში»
        { re: new RegExp(`${B}${NUM}\\s+${roomWord}`, 'giu'), room: (m) => m[1] },
        // «ნომერი 2012», «ოთახში 2012-ში»
        { re: new RegExp(`${B}${roomWord}\\s+(?:№\\s*)?${NUM}${E}`, 'giu'), room: (m) => m[1] },
      ],
    }
  }
  if (lang === 'en') {
    const nums = enNumbers()
    const numAlt = alt(nums.keys())
    const pre = `(?:${B}(?:on|at|in)\\s+(?:the\\s+)?)?`
    const toNum = (s: string) => (/^\d+$/.test(s) ? Number(s) : (nums.get(s.toLowerCase()) ?? null))
    return {
      floor: [
        // «on the second floor», «2nd floor», «ground floor»
        { re: new RegExp(`${pre}${B}(\\d{1,3}|${numAlt})(?:st|nd|rd|th)?\\s+(?:floor|level)${E}`, 'giu'), floor: (m) => toNum(m[1]) },
        // «floor 2», «level two»
        { re: new RegExp(`${pre}${B}(?:floor|level)\\s+(?:number\\s+)?(\\d{1,3}|${numAlt})${E}`, 'giu'), floor: (m) => toNum(m[1]) },
      ],
      room: [
        // «in room 2012», «apartment 15», «unit No. 3»
        { re: new RegExp(`${pre}${B}(?:room|unit|apartment|flat|office|suite|number|no\\.?)\\s+(?:number\\s+|no\\.?\\s*|#\\s*)?(\\d{1,5}[a-z]?)${E}`, 'giu'), room: (m) => m[1] },
      ],
    }
  }
  // длинные основы первыми: «пятнадцатом» не должно стать «пятым»
  const stems = RU_ORD_STEMS.slice(1)
    .map((s, i) => ({ re: new RegExp(`^${s}`, 'iu'), n: i + 1, len: s.length }))
    .sort((a, b) => b.len - a.len)
  const ruOrd = (w: string, first?: string) => {
    const base = stems.find((s) => s.re.test(w))?.n ?? null
    if (first && /^двадцат/i.test(first)) return base === null ? 20 : 20 + base
    return base
  }
  const ordWord = `(?:(двадцать)\\s+)?((?:${RU_ORD_STEMS.slice(1).join('|')})[\\p{L}]*)`
  const pre = `(?:${B}(?:на|в|во)\\s+)?`
  const floorWord = 'этаж[\\p{L}]*'
  const roomWord = '(?:номер|помещени|комнат|квартир|кабинет|офис)[\\p{L}]*'
  return {
    floor: [
      // «на втором этаже», «двадцать первый этаж»
      { re: new RegExp(`${pre}${B}${ordWord}\\s+${floorWord}`, 'giu'), floor: (m) => ruOrd(m[2], m[1]) },
      // «2 этаж», «2-й этаж»
      { re: new RegExp(`${pre}${B}(\\d{1,3})(?:-?[\\p{L}]{1,3})?\\s+${floorWord}`, 'giu'), floor: (m) => Number(m[1]) },
      // «этаж 2», «этаж второй»
      { re: new RegExp(`${pre}${B}${floorWord}\\s+(?:(\\d{1,3})${E}|${ordWord})`, 'giu'), floor: (m) => (m[1] ? Number(m[1]) : ruOrd(m[3], m[2])) },
    ],
    room: [
      // «в номере 2012», «помещение № 15»
      { re: new RegExp(`${pre}${B}${roomWord}\\s+(?:№\\s*)?(\\d{1,5}[а-яa-z]?)${E}`, 'giu'), room: (m) => m[1] },
      // «2012 номер»
      { re: new RegExp(`${pre}${B}(\\d{1,5})\\s+${roomWord}`, 'giu'), room: (m) => m[1] },
    ],
  }
}

// ── места проекта ────────────────────────────────────────────────────────

/** Номер этажа по коду (F02 → 2) или названию («Этаж 2», «Floor 2», «სართული 2»). */
export function floorNumber(p: VoicePlace): number | null {
  if (p.kind !== 'floor') return null
  const byCode = /^F0*(\d+)$/i.exec(p.code)
  if (byCode) return Number(byCode[1])
  const byName = /^(?:этаж|floor|level|სართული)\s*(-?\d+)$/iu.exec(p.name.trim())
  return byName ? Number(byName[1]) : null
}

/** Номер помещения по коду: R2012 → «2012», 101А → «101а». */
export function roomKey(code: string): string | null {
  const m = /^[\p{L}]{0,3}-?(\d+[\p{L}]?)$/u.exec(code.trim())
  return m ? m[1].toLowerCase() : null
}

const commonPrefix = (a: string, b: string) => {
  const x = a.split('.')
  const y = b.split('.')
  let i = 0
  while (i < x.length && i < y.length && x[i] === y[i]) i++
  return i
}

/** Из нескольких одинаковых мест берёт то, что ближе к текущему (тот же корпус и секция); ничья — null. */
function closest(cands: VoicePlace[], contextPath: string | null): VoicePlace | null {
  if (cands.length === 1) return cands[0]
  if (cands.length === 0 || !contextPath) return null
  const scored = cands.map((c) => ({ c, s: commonPrefix(c.path, contextPath) })).sort((a, b) => b.s - a.s)
  return scored[0].s > 0 && scored[0].s > scored[1].s ? scored[0].c : null
}

/** Этаж, на котором лежит место (по пути). */
function floorOf(p: VoicePlace, byPath: Map<string, VoicePlace>): number | null {
  const parts = p.path.split('.')
  for (let i = parts.length; i > 0; i--) {
    const n = byPath.get(parts.slice(0, i).join('.'))
    if (n?.kind === 'floor') return floorNumber(n)
  }
  return null
}

function tidy(text: string, lang: VoiceLang): string {
  const t = text
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,.;:])(?:\s*[,.;:])+/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,.;:—–-]+|[\s,;:—–-]+$/g, '')
  // в грузинском заглавных нет: toUpperCase превратил бы мхедрули в мтаврули
  return t && lang !== 'ka' ? t.charAt(0).toLocaleUpperCase() + t.slice(1) : t
}

/**
 * Что могли иметь в виду на названном этаже, если номер с этажом не сходится.
 * Номера обычно = этаж + две цифры: «2 этаж, 2012» → 212, «20 этаж, 212» → 2012.
 * Такого помещения нет — вариантом остаётся сам этаж (в том же корпусе, что и названный номер).
 */
function mismatchAlternatives(key: string, floor: number, said: VoicePlace, rooms: VoicePlace[], places: VoicePlace[], byPath: Map<string, VoicePlace>): VoiceChoice[] {
  const tail = key.replace(/\D/g, '').slice(-2)
  const want = `${floor}${tail}`
  const onFloor = rooms.filter((r) => roomKey(r.code) === want && floorOf(r, byPath) === floor)
  const room = closest(onFloor, said.path)
  if (room) return [{ id: room.id, room: want, floor }]
  const fl = closest(places.filter((p) => floorNumber(p) === floor), said.path)
  return fl ? [{ id: fl.id, room: null, floor }] : []
}

const isRoomLike = (p: VoicePlace) => p.kind !== 'floor' && p.kind !== 'building' && p.kind !== 'section' && p.kind !== 'site'

/** Находит первое совпадение, для которого `pick` дал значение, и вырезает его из текста. */
function cut<T>(text: string, re: RegExp, pick: (m: RegExpExecArray) => T | null): { text: string; value: T | null } {
  re.lastIndex = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const value = pick(m)
    if (value !== null) return { text: `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`, value }
    if (m[0].length === 0) re.lastIndex++
  }
  return { text, value: null }
}

export function parseVoiceNote(input: string, lang: VoiceLang, places: VoicePlace[], contextLocationId: string | null): VoiceParse {
  const { floor: floorPats, room: roomPats } = patterns(lang)
  let rest = ` ${input} `
  let room: string | null = null
  let floor: number | null = null

  // сначала номер (он точнее), затем этаж; найденное вырезаем из текста
  for (const p of roomPats) {
    const r = cut(rest, p.re, p.room!)
    rest = r.text
    room = r.value
    if (room !== null) break
  }
  for (const p of floorPats) {
    const r = cut(rest, p.re, p.floor!)
    rest = r.text
    floor = r.value
    if (floor !== null) break
  }

  const byPath = new Map(places.map((p) => [p.path, p]))
  const contextPath = places.find((p) => p.id === contextLocationId)?.path ?? null
  const rooms = places.filter(isRoomLike)

  // номер без слова «номер»: одинокое число из 3–5 цифр, если такое помещение есть в проекте
  if (room === null) {
    const keys = new Set(rooms.map((p) => roomKey(p.code)).filter(Boolean))
    const r = cut(rest, new RegExp(`${B}(\\d{3,5})(?:-[\\p{L}]+)?${E}`, 'gu'), (m) => (keys.has(m[1]) ? m[1] : null))
    rest = r.text
    room = r.value
  }

  const result: VoiceParse = { locationId: null, text: tidy(rest, lang), room, floor, roomNotFound: false, roomAmbiguous: false, floorMismatch: null, floorAmbiguous: false, choices: [] }

  if (room !== null) {
    const key = room.toLowerCase()
    let cands = rooms.filter((p) => roomKey(p.code) === key)
    const spoken = floor
    if (cands.length > 1 && spoken !== null) {
      const onFloor = cands.filter((c) => floorOf(c, byPath) === spoken)
      if (onFloor.length > 0) cands = onFloor
    }
    const hit = cands.length > 0 ? closest(cands, contextPath) : null
    if (hit) {
      const real = floorOf(hit, byPath)
      if (spoken === null || real === null || real === spoken) {
        result.locationId = hit.id
        return result
      }
      // этаж и номер не сходятся: что-то одно расслышано или сказано не так — предлагаем выбрать
      result.floorMismatch = real
      result.choices = [...mismatchAlternatives(key, spoken, hit, rooms, places, byPath), { id: hit.id, room: key, floor: real }]
      return result
    }
    if (cands.length === 0) result.roomNotFound = true
    else {
      // такой номер есть в нескольких корпусах: этаж не выбираем, пусть человек укажет место сам
      result.roomAmbiguous = true
      return result
    }
  }

  if (floor !== null) {
    const spoken = floor
    const floors = places.filter((p) => floorNumber(p) === spoken)
    const hit = closest(floors, contextPath)
    if (hit) result.locationId = hit.id
    else if (floors.length > 1) result.floorAmbiguous = true
  }
  return result
}
