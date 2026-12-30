// Готовая фраза о списке: сколько и что главное. Её составляет код из ответа базы, поэтому она всегда верна.
// Модель повторяет её, если вопрос о самом списке, или отвечает на частный вопрос; не прошла сверку — человеку уходит эта фраза.
import { human, mainRecord } from './compact.ts'
import type { Lang } from './prompt.ts'

type Json = Record<string, unknown>
/** ru — «… задач» (родительный, множественное), ka — единственное, en — множественное */
type Label = Record<Lang, string>

const TASKS: Record<string, Label> = {
  open: { ru: 'открытых задач', ka: 'ღია დავალება', en: 'open tasks' },
  in_progress: { ru: 'задач в работе', ka: 'მიმდინარე დავალება', en: 'tasks in progress' },
  blocked: { ru: 'заблокированных задач', ka: 'დაბლოკილი დავალება', en: 'blocked tasks' },
  overdue: { ru: 'просроченных задач', ka: 'ვადაგადაცილებული დავალება', en: 'overdue tasks' },
  done: { ru: 'выполненных задач', ka: 'შესრულებული დავალება', en: 'completed tasks' },
  all: { ru: 'задач', ka: 'დავალება', en: 'tasks' },
}
const NOTES: Record<string, Label> = {
  open: { ru: 'открытых заметок', ka: 'ღია შენიშვნა', en: 'open notes' },
  done: { ru: 'закрытых заметок', ka: 'დახურული შენიშვნა', en: 'closed notes' },
  all: { ru: 'заметок', ka: 'შენიშვნა', en: 'notes' },
}
const MEETINGS: Record<string, Label> = {
  upcoming: { ru: 'предстоящих совещаний', ka: 'დაგეგმილი თათბირი', en: 'upcoming meetings' },
  past: { ru: 'прошедших совещаний', ka: 'გასული თათბირი', en: 'past meetings' },
  all: { ru: 'совещаний', ka: 'თათბირი', en: 'meetings' },
}
const SCHEDULE: Record<string, Label> = {
  not_finished: { ru: 'незавершённых работ', ka: 'დაუსრულებელი სამუშაო', en: 'unfinished activities' },
  late: { ru: 'отстающих работ', ka: 'ჩამორჩენილი სამუშაო', en: 'late activities' },
  in_progress: { ru: 'работ, которые идут сейчас', ka: 'მიმდინარე სამუშაო', en: 'activities in progress' },
  due_not_started: { ru: 'работ с просроченным началом', ka: 'დაგვიანებით დასაწყები სამუშაო', en: 'activities that should have started' },
  starting_soon: { ru: 'ближайших работ', ka: 'უახლოესი სამუშაო', en: 'activities starting soon' },
  critical: { ru: 'работ на критическом пути', ka: 'კრიტიკული გზის სამუშაო', en: 'critical path activities' },
  done: { ru: 'завершённых работ', ka: 'დასრულებული სამუშაო', en: 'completed activities' },
  all: { ru: 'работ в графике', ka: 'გრაფიკის სამუშაო', en: 'schedule activities' },
}
const PROGRESS: Record<string, Label> = {
  not_done: { ru: 'незавершённых объёмов', ka: 'დაუსრულებელი მოცულობა', en: 'unfinished quantities' },
  not_started: { ru: 'неначатых объёмов', ka: 'დაუწყებელი მოცულობა', en: 'quantities not started' },
  in_progress: { ru: 'объёмов в работе', ka: 'მიმდინარე მოცულობა', en: 'quantities in progress' },
  late: { ru: 'отстающих объёмов', ka: 'ჩამორჩენილი მოცულობა', en: 'late quantities' },
  waiting_approval: { ru: 'объёмов на подтверждении', ka: 'დასადასტურებელი მოცულობა', en: 'quantities waiting for approval' },
  disputed: { ru: 'объёмов с расхождением', ka: 'მოცულობა შეუსაბამობით', en: 'quantities with discrepancies' },
  done: { ru: 'выполненных объёмов', ka: 'შესრულებული მოცულობა', en: 'completed quantities' },
  all: { ru: 'объёмов', ka: 'მოცულობა', en: 'quantities' },
}
const REQUESTS: Record<string, Label> = {
  active: { ru: 'заявок на закупку в работе', ka: 'მიმდინარე შესყიდვის მოთხოვნა', en: 'active purchase requests' },
  waiting_me: { ru: 'ждущих вас заявок', ka: 'თქვენს მოლოდინში მყოფი მოთხოვნა', en: 'purchase requests waiting for you' },
  delivered: { ru: 'полученных заявок', ka: 'მიღებული მოთხოვნა', en: 'delivered requests' },
  closed: { ru: 'закрытых заявок', ka: 'დახურული მოთხოვნა', en: 'closed requests' },
  all: { ru: 'заявок на закупку', ka: 'შესყიდვის მოთხოვნა', en: 'purchase requests' },
}
const INSPECTIONS: Label = { ru: 'инспекций', ka: 'ინსპექცია', en: 'inspections' }
const REMARKS: Label = { ru: 'инспекций с открытыми замечаниями', ka: 'ინსპექცია ღია შენიშვნებით', en: 'inspections with open remarks' }
const CONTRACTORS: Label = { ru: 'подрядчиков на проекте', ka: 'პროექტის კონტრაქტორი', en: 'project contractors' }

const TYPES: Record<string, Label> = {
  issue: { ru: 'проблемы', ka: 'პრობლემები', en: 'issues' },
  rfi: { ru: 'RFI', ka: 'RFI', en: 'RFI' },
  punch: { ru: 'замечания', ka: 'შენიშვნები', en: 'punch items' },
  constraint: { ru: 'ограничения', ka: 'შეზღუდვები', en: 'constraints' },
  action_item: { ru: 'поручения', ka: 'მითითებები', en: 'action items' },
  review: { ru: 'проверки', ka: 'შემოწმებები', en: 'reviews' },
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

function count(label: Label, total: number, lang: Lang, own: boolean, about: string[]): string {
  const extra = about.filter(Boolean).join(', ')
  const tail = extra ? ` (${extra})` : ''
  if (lang === 'ru') {
    const head = own ? `У вас ${label.ru}` : cap(label.ru)
    return total > 0 ? `${head}${tail}: ${total}.` : `${head}${tail}${label.ru.includes(',') ? ',' : ''} нет.`
  }
  if (lang === 'ka') {
    if (own && total === 0) return `თქვენ არ გაქვთ ${label.ka}${tail}.`
    return total > 0 ? `${own ? 'თქვენი ' : ''}${label.ka}${tail}: ${total}.` : `${label.ka}${tail} არ არის.`
  }
  if (total === 0) return own ? `You have no ${label.en}${tail}.` : `No ${label.en}${tail}.`
  return `${own ? `Your ${label.en}` : cap(label.en)}${tail}: ${total}.`
}

const say = (lang: Lang, ru: string, ka: string, en: string) => ({ ru, ka, en })[lang]

/** Второе предложение: главная запись. Одна запись — просто она, без «самая». */
function lead(tool: string, data: Json, args: Json, lang: Lang, total: number): string {
  const items = data.items as Json[]
  const one = total === 1
  const main = one ? items[0] : mainRecord(tool, data, args)?.record
  if (!main) return ''
  const title = `«${(str(main.title) || str(main.name) || str(main.text)).slice(0, 90)}»`
  switch (tool) {
    case 'my_tasks':
    case 'search_tasks': {
      const due = human(str(main.due_date))
      if (one) return say(lang, `Это ${title}${due && `, срок ${due}`}.`, `ეს არის ${title}${due && `, ვადა ${due}`}.`, `It is ${title}${due && `, due ${due}`}.`)
      if (main.overdue) return say(lang, `Самая старая — ${title}, срок ${due}.`, `ყველაზე ძველია ${title}, ვადა ${due}.`, `The oldest is ${title}, due ${due}.`)
      return say(lang, `Ближайший срок — ${due}, ${title}.`, `უახლოესი ვადაა ${due}, ${title}.`, `The nearest due date is ${due}, ${title}.`)
    }
    case 'meetings': {
      const at = human(str(main.when))
      if (args.when === 'past') return say(lang, `Последнее — ${at}, ${title}.`, `ბოლო იყო ${at}, ${title}.`, `The last one was ${at}, ${title}.`)
      return say(lang, `Ближайшее — ${at}, ${title}.`, `უახლოესია ${at}, ${title}.`, `The next one is ${at}, ${title}.`)
    }
    case 'field_notes':
      return one ? say(lang, `Это ${title}.`, `ეს არის ${title}.`, `It is ${title}.`) : say(lang, `Последняя — ${title}.`, `ბოლოა ${title}.`, `The latest is ${title}.`)
    case 'inspections': {
      const day = human(str(main.date))
      return one ? say(lang, `Это ${title}, ${day}.`, `ეს არის ${title}, ${day}.`, `It is ${title}, ${day}.`) : say(lang, `Последняя — ${title}, ${day}.`, `ბოლოა ${title}, ${day}.`, `The latest is ${title}, ${day}.`)
    }
    case 'schedule': {
      const from = human(str(main.start_date))
      const to = human(str(main.finish_date))
      if (main.late && main.is_critical)
        return say(lang, `Самая важная — ${title}: она на критическом пути, срок был ${to}.`, `ყველაზე მნიშვნელოვანია ${title}: ის კრიტიკულ გზაზეა, ვადა იყო ${to}.`, `The most important is ${title}: it is on the critical path and was due ${to}.`)
      if (main.late) return say(lang, `Дольше всех отстаёт ${title}, срок был ${to}.`, `ყველაზე დიდხანს ჩამორჩება ${title}, ვადა იყო ${to}.`, `The longest delayed is ${title}, it was due ${to}.`)
      return one || args.state === 'starting_soon' ? say(lang, `${one ? 'Это' : 'Первая —'} ${title}, начало ${from}.`, `${one ? 'ეს არის' : 'პირველია'} ${title}, დაწყება ${from}.`, `${one ? 'It is' : 'The first is'} ${title}, starting ${from}.`) : ''
    }
    case 'work_progress': {
      const done = `${main.done_qty} / ${main.planned_qty} ${str(main.unit)}, ${main.percent}%`
      if (one) return say(lang, `Это ${title}: сделано ${done}.`, `ეს არის ${title}: შესრულებულია ${done}.`, `It is ${title}: done ${done}.`)
      const place = str(main.place)
      return say(lang, `Дольше всех отстаёт ${title}${place && `, ${place}`}, срок был ${human(str(main.planned_finish))}.`, `ყველაზე დიდხანს ჩამორჩება ${title}${place && `, ${place}`}, ვადა იყო ${human(str(main.planned_finish))}.`, `The longest delayed is ${title}${place && `, ${place}`}, it was due ${human(str(main.planned_finish))}.`)
    }
    case 'purchase_requests':
      return one ? say(lang, `Это ${title}.`, `ეს არის ${title}.`, `It is ${title}.`) : say(lang, `Вас ждёт ${title}.`, `თქვენ გელოდებათ ${title}.`, `${title} waits for you.`)
  }
  return ''
}

/** null — инструмент отдаёт не список */
export function summaryOf(tool: string, data: Json, args: Json, lang: Lang): string | null {
  if (!Array.isArray(data.items)) return null
  const items = data.items as Json[]
  const total = Number(data.total ?? items.length)
  const query = str(args.query) && `«${str(args.query)}»`
  const place = str(data.place) || str(args.place)
  const who = args.assignee === 'me' ? '' : str(args.assignee)
  const build = (label: Label, own = false) => [count(label, total, lang, own, [TYPES[str(args.type)]?.[lang] ?? '', who, place, query]), total > 0 && lead(tool, data, args, lang, total)].filter(Boolean).join(' ')
  switch (tool) {
    case 'my_tasks':
      return build(args.overdue_only ? TASKS.overdue : TASKS.open, true)
    case 'search_tasks':
      return build(TASKS[str(args.status) || 'open'] ?? TASKS.all, args.assignee === 'me')
    case 'field_notes':
      return build(NOTES[str(args.status) || 'open'] ?? NOTES.all, args.to_me === true)
    case 'meetings':
      return build(MEETINGS[str(args.when) || 'all'] ?? MEETINGS.all)
    case 'schedule':
      return build(SCHEDULE[str(args.state) || 'not_finished'] ?? SCHEDULE.all)
    case 'work_progress':
      return build(PROGRESS[str(args.state) || 'not_done'] ?? PROGRESS.all)
    case 'purchase_requests':
      return build(REQUESTS[str(args.show) || 'active'] ?? REQUESTS.all)
    case 'inspections':
      return build(args.open_remarks_only ? REMARKS : INSPECTIONS)
    case 'contractors': {
      const firms = items.filter((i) => i.kind !== 'client').map((i) => str(i.company))
      const names = firms.slice(0, 5).join(', ')
      return `${count(CONTRACTORS, firms.length, lang, false, [query]).replace(/\.$/, '')}${names && ` — ${names}`}${firms.length > 5 ? '…' : '.'}`
    }
  }
  return null
}
