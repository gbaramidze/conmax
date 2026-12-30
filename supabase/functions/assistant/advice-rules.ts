// Совет по письму, чистая часть: кому письмо пришло, к кому обращаются, чья это работа, какие дела человека с письмом связаны.
// Модель говорит только, о чём письмо и что в нём просят. Нужно ли действие самого человека, решает код: по адресам, обращению
// и должности. Маленькая модель на этом вопросе ошибалась в каждом втором письме. Запросы к модели — advice.ts.
import { type Addr, aboutMail } from './letters.ts'
import { fit, words } from './names.ts'
import type { Lang } from './prompt.ts'

/** act — нужно действие, know — к сведению, other — дело другого человека, skip — рассылка, благодарность */
export type Verdict = 'act' | 'know' | 'other' | 'skip'
export const KINDS = ['request', 'information', 'advertising', 'thanks', 'automatic'] as const
export type Kind = (typeof KINDS)[number]
export const TOPICS = ['money', 'contract', 'purchase', 'delivery', 'design', 'documents', 'works', 'safety', 'security', 'staff', 'office', 'meeting', 'other'] as const
export type Topic = (typeof TOPICS)[number]
/** Почему такой совет; словами это говорит сайт */
export type Reason =
  | 'named' // просят вас по имени
  | 'mine' // тема — ваша работа
  | 'everyone' // просят всех или о том, что касается каждого
  | 'personal' // пришло лично, а чья это работа, по должности не видно
  | 'named_other' // просят по имени другого
  | 'topic_other' // тема — работа другой должности
  | 'copy' // просят других, вы в копии
  | 'info' // ничего не просят
  | 'ad' | 'thanks' | 'auto'
/** to — письмо пришло лично, cc — в копии, list — на общий адрес */
export type Box = 'to' | 'cc' | 'list'

/** Задача или документ человека (public.assistant_me) */
export interface Thing {
  kind: 'task' | 'document'
  key: string | null
  title: string
  project: string
  place: string | null
  status: string | null
  due: string | null
  mine: boolean
  link: string
}
export interface Me { name: string; position: string | null; about: string; mailbox: string | null; things: Thing[] }

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Без адреса ящика выдумывать нечего: считаем, что письмо пришло лично */
export function boxOf(mailbox: string | null, to: Addr[], cc: Addr[]): Box {
  if (!mailbox || to.some((x) => same(x.address, mailbox))) return 'to'
  return cc.some((x) => same(x.address, mailbox)) ? 'cc' : 'list'
}

const GREETING =
  /^(?:здравствуй(?:те)?|добр(?:ый|ое|ого)|день|дня|утро|утра|вечер|привет|приветствую|уважаем(?:ый|ая|ые)|господин|госпожа|и|а|hi|hello|hey|dear|good|morning|afternoon|evening|mr|mrs|ms|and|გამარჯობა\p{L}*|მოგესალმები\p{L}*|სალამი|დილა|დღე|საღამო|მშვიდობისა\p{L}*|ბატონო|ქალბატონო|პატივცემულო|ძვირფასო|და)$/iu

/** «Фёдор, пришлите фото»: обращение в начале письма. people — все, кто есть в письме. null — обращения нет */
export function addressedTo(text: string, reader: string, people: string[]): 'reader' | 'other' | null {
  const own = words(reader)[0]
  // первое слово имени; адрес вместо имени ничего не даёт
  const others = people.filter((p) => !p.includes('@') && !same(p, reader)).map((p) => words(p)[0]).filter(Boolean)
  for (const part of text.trim().slice(0, 160).split(/[,!:;.\n]+/).filter((s) => s.trim()).slice(0, 3)) {
    const rest = part.trim().split(/[^\p{L}]+/u).filter((w) => w.length > 1 && !GREETING.test(w))
    if (rest.length === 0) continue
    const names = rest.map((w) => words(w)[0])
    const known = (w: string[]) => (own && fit(w, own) ? 'reader' : others.some((o) => fit(w, o)) ? 'other' : null)
    // в обращении только имена: «Пётр Иванович», «Пётр, Фёдор»; слова между ними — уже само письмо
    if (names.length > 3 || !known(names[0])) return null
    if (names.length > 1 && names.slice(1).some((w, i) => !known(w) && !/(?:вич|вна|ovich|evich|ovna|evna)$/i.test(rest[i + 1]) && !people.some((p) => words(p).some((x) => fit(x, w))))) return null
    return names.some((w) => known(w) === 'reader') ? 'reader' : 'other'
  }
  return null
}

const ROBOT = /(?:no-?reply|do-?not-?reply|newsletter|mailer|notification|robot|рассылк)/i
const UNSUBSCRIBE = /отписаться|отказаться от рассылки|unsubscribe|გამოწერის გაუქმება/i
const REQUEST = /прос(?:им|ьба|ю)(?!\p{L})|подтверд|оплат|согласу|пришлите|please|confirm|approve|payment due|გთხოვ|დაადასტურ|გადაიხად/iu
/** Рассылка или уведомление без просьб: модель о таком письме не спрашивают */
export const automatic = (address: string, text: string) => (ROBOT.test(address) || UNSUBSCRIBE.test(text)) && !REQUEST.test(text)

/** Темы, которые касаются каждого: отпуск, офис, встреча */
const COMMON: Topic[] = ['staff', 'office', 'meeting', 'other']
const ALL: Topic[] = [...TOPICS]
/** Чьё это обычно дело. Точнее — строка человека «Чем я занимаюсь» */
const POSITIONS: [RegExp, Topic[]][] = [
  [/финанс|бухгалт|эконом|сметчик|financ|account|cost|budget|ფინანს|ბუღალტ|ეკონომისტ/iu, ['money', 'contract']],
  [/закуп|снабж|purchas|procure|supply|შესყიდვ|მომარაგ/iu, ['purchase', 'delivery', 'money']],
  [/кладов|склад|store|warehouse|საწყობ/iu, ['delivery']],
  [/охран\p{L}* труда|(?<!\p{L})(?:ОТ|ТБ|HSE)(?!\p{L})|safety|უსაფრთხოების ტექნიკ|შრომის უსაფრთხო/iu, ['safety']],
  [/охран|security|დაცვ/iu, ['security', 'safety']],
  [/юрист|lawyer|legal|იურისტ/iu, ['contract']],
  [/кадр|персонал|(?<!\p{L})HR(?!\p{L})|human|კადრ|პერსონალ/iu, ['staff']],
  [/(?<!\p{L})ПТО(?!\p{L})|технический отдел|პტო|ტექნიკური განყოფილ/iu, ['design', 'documents']],
  [/слаботоч|electric|электри|low-current|ელექტრ|სუსტი დენ|mechanic|вентиляц|сантех|(?<!\p{L})(?:ОВ|ВК|HVAC)(?!\p{L})|მექანიკ|ვენტილ/iu, ['design', 'documents', 'works']],
  [/(?<!\p{L})ГИП(?!\p{L})|главн\p{L}* инженер|архитект|проектировщик|architect|design|არქიტექტ|პროექტანტ|დამპროექტ/iu, ['design', 'documents']],
  [/прораб|мастер|foreman|superintendent|site (?:manager|engineer)|начальник участка|პრორაბ|ოსტატ|უბნის უფროს/iu, ['works', 'delivery', 'safety']],
  [/качеств|quality|ხარისხ/iu, ['works', 'documents']],
  [/проект|project|პროექტ|учредител|директор|владел|owner|director|დირექტორ|დამფუძნებ/iu, ALL],
]
/** О чём человек написал в строке «Чем я занимаюсь» */
const ABOUT: Partial<Record<Topic, RegExp>> = {
  money: /сч[её]т|оплат|плат[её]ж|бюджет|сверк|финанс|invoice|payment|budget|ინვოის|ანგარიშ|გადახდ|ბიუჯეტ/iu,
  contract: /договор|контракт|доверенност|претензи|юрид|contract|legal|ხელშეკრულებ|იურიდ/iu,
  purchase: /закуп|снабж|поставщик|тендер|коммерческ|purchas|procure|supplier|quotation|შესყიდვ|მომწოდებ|ტენდერ/iu,
  delivery: /поставк|доставк|при[её]мк\p{L}* (?:материал|бетон)|разгрузк|склад|deliver|unload|warehouse|მიწოდებ|საწყობ|განტვირთ/iu,
  design: /черт[её]ж|проектир|узл|согласован|архитект|фасад|design|drawing|facade|ნახაზ|პროექტირ|ფასად|არქიტექტ/iu,
  documents: /исполнительн|документац|акт(?:ы|ов|ам)(?!\p{L}| сверк)|об[ъь][её]м|as-built|documentation|დოკუმენტაცი|აქტებ/iu,
  works: /монолит|бетон|кладк|отделк|монтаж|бригад|стройк|concrete|installation|crew|ბეტონ|მონტაჟ|ბრიგად|მოპირკეთ/iu,
  safety: /охран\p{L}* труда|безопасност|огражден|safety|უსაფრთხო/iu,
  security: /охран(?!\p{L}* труда)|пропуск|security|დაცვ|საშვებ/iu,
  staff: /кадр|персонал|отпуск|при[её]м на работу|staff|hiring|vacation|კადრ|შვებულებ/iu,
}
const NOT = /(?<!\p{L})(?:не|кроме|без|not|except|არ)\s+[^.,;\n]*/giu

/** Темы, за которые человек отвечает; null — ни должность, ни строка о себе этого не говорят */
export function topicsOf(position: string | null, about: string): Topic[] | null {
  const named = (s: string) => (Object.entries(ABOUT) as [Topic, RegExp][]).filter(([, re]) => re.test(s)).map(([t]) => t)
  const own = position ? POSITIONS.find(([re]) => re.test(position))?.[1] : undefined
  const said = named(about.replace(NOT, ' '))
  const not = named((about.match(NOT) ?? []).join(' '))
  if (!own && said.length === 0) return null
  return [...new Set([...(own ?? []), ...said])].filter((t) => !not.includes(t) || said.includes(t))
}

/** Нужно ли действие самого человека. В сомнении просьбу, которая пришла лично, не называем чужой */
export function settle(x: { kind: Kind; topic: Topic; todo: number; box: Box; addressed: 'reader' | 'other' | null; topics: Topic[] | null }): { verdict: Verdict; reason: Reason } {
  const mine = x.topics === null || x.topics.includes(x.topic)
  if (x.todo === 0 || x.kind !== 'request') {
    // просьбу модель выписала, а вид назвала другой: рекламе верим, остальное считаем просьбой
    if (x.kind === 'advertising') return { verdict: 'skip', reason: 'ad' }
    if (x.todo === 0) return x.kind === 'thanks' ? { verdict: 'skip', reason: 'thanks' } : x.kind === 'automatic' ? { verdict: 'skip', reason: 'auto' } : { verdict: 'know', reason: 'info' }
  }
  if (x.addressed === 'reader') return { verdict: 'act', reason: 'named' }
  if (x.addressed === 'other') return { verdict: 'other', reason: 'named_other' }
  if (x.box === 'cc') return mine ? { verdict: 'know', reason: 'copy' } : { verdict: 'other', reason: 'copy' }
  if (COMMON.includes(x.topic)) return { verdict: 'act', reason: 'everyone' }
  if (!mine) return { verdict: 'other', reason: 'topic_other' }
  return { verdict: 'act', reason: x.topics === null ? 'personal' : 'mine' }
}

/** Слова, по которым дела не связать: действия, места, служебное */
const EMPTY =
  /^(?:согласова|провер|сдела|приня|переда|подготов|подпис|отправ|получ|постав(?:ить|ьте)|выполн|завершит|нужн|срочн|корпус|этаж|секци|проект|работ|объект|площадк|лист|письм|вопрос|для|при|check|approve|prepare|send|make|floor|building|project|work|with|from|this|that|შეამოწმ|შეთანხმ|მოამზად|სართულ|კორპუს|პროექტ|სამუშაო|ობიექტ)/iu

/** До 3 дел человека, о которых, похоже, и письмо: по номеру или по словам названия */
export function related(subject: string, text: string, things: Thing[]): Thing[] {
  const all = `${subject}\n${text}`
  const head = words(subject)
  const body = words(text)
  const score = (t: Thing) => {
    if (t.key && new RegExp(`(?<![\\p{L}\\d-])${t.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\d])`, 'iu').test(all)) return 100
    const own = t.title.split(/[^\p{L}]+/u).filter((w) => w.length > 3 && !EMPTY.test(w)).map((w) => words(w)[0])
    const inHead = own.filter((w) => head.some((x) => fit(w, x))).length
    const hits = own.filter((w) => head.some((x) => fit(w, x)) || body.some((x) => fit(w, x))).length
    if (own.length === 1) return hits === 1 && inHead === 1 && own[0][0].length >= 6 ? 1 : 0
    return hits >= 2 && hits / own.length >= 0.5 ? hits + inHead : 0
  }
  return things
    .map((t) => ({ t, n: score(t) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || Number(b.t.mine) - Number(a.t.mine))
    .slice(0, 3)
    .map((x) => x.t)
}

/** «Разбери почту за сегодня», «На какие письма мне ответить?» — совет по каждому письму, а не список */
export const wantsTriage = (question: string) =>
  aboutMail(question) &&
  /(?<!\p{L})(?:разбер|разгреб|рассортир|დაახარისხ|გაარჩი|გადაარჩი|დამიხარისხ|sort (?:out )?(?:my|the|today)|triage|go through)|(?:на (?:какие|какое)|какие) \p{L}*\s*письм\p{L}* [^?]*(?:ответ|требу)|кому [^?]*ответить|წერილ\p{L}* [^?]*(?:ვუპასუხ|პასუხი (?:გავცე|სჭირდება))|(?:which|what) (?:letters?|e-?mails?|messages?|mail) [^?]*(?:answer|reply|respond)/iu.test(question)

/** Черновик выдаёт, мужчина пишет или женщина: этого помощник не знает и угадывать не должен */
export const gendered = (text: string, lang: Lang) =>
  lang === 'ru' &&
  (/(?<!\p{L})(?:соглас(?:ен|на)|готова?|рада?|долж(?:ен|на)|уверена?|вынужден[а]?|обязана?)(?!\p{L})/iu.test(text) ||
    /(?:^|[.!?,]\s+|(?<!\p{L})я\s+(?:уже\s+|не\s+)?|(?<!\p{L})и\s+)\p{L}{2,}[иеаяуы]ла?(?!\p{L})/imu.test(text))

const HELLO: Record<Lang, (name: string) => string> = {
  ru: (n) => (n ? `${n}, здравствуйте!` : 'Здравствуйте!'),
  ka: (n) => (n ? `გამარჯობა, ${n}!` : 'გამარჯობა!'),
  en: (n) => (n ? `Hello ${n},` : 'Hello,'),
}
const LETTERS: Record<Lang, RegExp> = { ru: /^\p{Lu}[а-яё]+$/u, ka: /^[ა-ჿ]+$/, en: /^[A-Z][a-z]+$/ }
const KA_SURNAME = /(?:შვილი|ძე|იანი|ანი|ელი|ური|ული|უა|ავა|აია|ია|ბერი)$/
/** Начало черновика. По имени — только если отправитель точно человек и имя написано буквами языка ответа */
export function greeting(sender: string, lang: Lang, address = ''): string {
  const parts = sender.trim().split(/\s+/)
  const person = parts.length === 2 && parts.every((p) => LETTERS[lang].test(p)) && (lang !== 'ka' || (KA_SURNAME.test(parts[1]) && !/ცია$/.test(parts[1])))
  // «Tech Supply» выглядит как имя и фамилия; у человека фамилия обычно есть и в адресе до @
  const box = words(address.split('@')[0])
  return HELLO[lang](person && (!address || lang !== 'en' || parts.some((p) => box.some((b) => fit(words(p)[0], b)))) ? parts[0] : '')
}
