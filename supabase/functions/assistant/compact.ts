// Ответ базы → короткие данные для модели: даты ДД.ММ.ГГГГ, состояния словами на языке ответа, без ссылок и пустых полей.
// Человеку данные показывает карточка из полного ответа, модели нужно лишь столько, чтобы написать одну-две фразы.
import type { Lang } from './prompt.ts'

type Json = Record<string, unknown>

const STATUS: Record<string, Record<Lang, string>> = {
  todo: { ru: 'не начата', ka: 'დაუწყებელი', en: 'not started' },
  not_started: { ru: 'не начата', ka: 'დაუწყებელი', en: 'not started' },
  in_progress: { ru: 'в работе', ka: 'მიმდინარე', en: 'in progress' },
  blocked: { ru: 'заблокирована', ka: 'დაბლოკილი', en: 'blocked' },
  review: { ru: 'на проверке', ka: 'შემოწმებაზე', en: 'in review' },
  done: { ru: 'выполнена', ka: 'შესრულებული', en: 'done' },
  cancelled: { ru: 'отменена', ka: 'გაუქმებული', en: 'cancelled' },
  open: { ru: 'открыта', ka: 'ღია', en: 'open' },
  scheduled: { ru: 'запланировано', ka: 'დაგეგმილი', en: 'scheduled' },
  minutes_draft: { ru: 'протокол в работе', ka: 'ოქმი მუშავდება', en: 'minutes in progress' },
  published: { ru: 'протокол опубликован', ka: 'ოქმი გამოქვეყნებულია', en: 'minutes published' },
  draft: { ru: 'черновик', ka: 'შავი ვერსია', en: 'draft' },
  issued: { ru: 'выдан', ka: 'გაცემულია', en: 'issued' },
  // вид компании
  client: { ru: 'заказчик', ka: 'დამკვეთი', en: 'client' },
  subcontractor: { ru: 'подрядчик', ka: 'კონტრაქტორი', en: 'contractor' },
  supplier: { ru: 'поставщик', ka: 'მომწოდებელი', en: 'supplier' },
  designer: { ru: 'проектировщик', ka: 'დამპროექტებელი', en: 'designer' },
  supervision: { ru: 'технадзор', ka: 'ტექზედამხედველობა', en: 'supervision' },
}
const label = (value: unknown, lang: Lang) => (typeof value === 'string' ? (STATUS[value]?.[lang] ?? value) : value)

// Служебное и то, что видно в карточке
const DROP = new Set([
  'link', 'offset', 'type', 'path', 'place_path', 'tax_id', 'total_float', 'verification', 'shown', 'shown_status', 'shown_state', 'blocked_reason',
  'plans', 'images', 'scheme_images', 'contains', 'area_m2', 'purpose', 'code', 'duration_min', 'participants', 'attachments', 'created_at', 'updated_at', 'tags',
])

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/
export const human = (s: string) => {
  const m = ISO.exec(s)
  return m && s.length <= 25 ? `${m[3]}.${m[2]}.${m[1]}${m[4] ? ` ${m[4]}` : ''}` : s
}

function tidy(value: unknown, lang: Lang): unknown {
  if (typeof value === 'string') return human(value.length > 400 ? `${value.slice(0, 400)}…` : value)
  if (Array.isArray(value)) return value.slice(0, 10).map((v) => tidy(v, lang))
  if (!value || typeof value !== 'object') return value
  const src = value as Json
  const out: Json = {}
  for (const [k, v] of Object.entries(src)) {
    if (DROP.has(k) || v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue
    if (k === 'status_category') {
      // название шага процесса пишут люди по-русски; на других языках надёжнее наша подпись
      out.status = lang === 'ru' && typeof src.status === 'string' ? src.status : label(v, lang)
    } else if (k === 'status' || k === 'state') {
      if (!('status_category' in src)) out[k] = label(v, lang)
    } else if (k === 'kind') out[k] = label(v, lang)
    else out[k] = tidy(v, lang)
  }
  return out
}

const earliest = (items: Json[], field: string) =>
  items.filter((i) => typeof i[field] === 'string').sort((a, b) => String(a[field]).localeCompare(String(b[field])))[0]

/**
 * Запись, которую можно назвать самой старой, ближайшей или важной. Выбирает код: маленькая модель в этом ошибается.
 * null — назвать нечего или видна только часть списка, отсортированного по-другому.
 */
export function mainRecord(tool: string, data: Json, args: Json): { record: Json; is: string } | null {
  const items = Array.isArray(data.items) ? (data.items as Json[]) : []
  if (items.length === 0) return null
  const whole = Number(data.total ?? items.length) <= items.length
  const pick = (record: Json | undefined, is: string) => (record ? { record, is } : null)
  switch (tool) {
    case 'my_tasks':
    case 'search_tasks':
      // открытые задачи база отдаёт по сроку, поэтому первая верна и для части списка
      if (args.status === 'done' || args.status === 'all') return null
      return items[0].overdue ? pick(items[0], 'the oldest overdue task') : items[0].due_date ? pick(items[0], 'the task with the nearest due date') : null
    case 'meetings':
      return args.when === 'upcoming' ? pick(items[0], 'the next meeting') : args.when === 'past' ? pick(items[0], 'the last meeting') : null
    case 'field_notes':
      return pick(items[0], 'the newest note')
    case 'inspections':
      return pick(items[0], 'the latest inspection')
    case 'schedule': {
      if (!whole) return null
      const late = items.filter((i) => i.late)
      const critical = earliest(late.filter((i) => i.is_critical), 'finish_date')
      if (critical) return pick(critical, 'the most important late work: it is on the critical path and delays the whole project')
      return late.length > 0 ? pick(earliest(late, 'finish_date'), 'the longest delayed work') : pick(earliest(items, 'start_date'), 'the work that starts first')
    }
    case 'work_progress':
      return whole ? pick(earliest(items.filter((i) => i.late), 'planned_finish'), 'the longest delayed work') : null
    case 'purchase_requests': {
      const waiting = items.find((i) => i.waiting_for_me)
      return waiting ? pick(waiting, 'the request that waits for this employee') : null
    }
    case 'contractors': {
      const worst = [...items].sort((a, b) => Number(b.overdue_tasks) - Number(a.overdue_tasks))[0]
      return Number(worst.overdue_tasks) > 0 ? pick(worst, 'the company with the most overdue tasks') : null
    }
  }
  return null
}

export function forModel(tool: string, data: unknown, lang: Lang, args: Json): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data
  const out = tidy(data, lang) as Json
  const items = (data as Json).items
  if (Array.isArray(items)) {
    const total = Number((data as Json).total ?? items.length)
    const list = (out.items as Json[] | undefined) ?? []
    if (items.length === 0) out.list_note = 'Nothing found.'
    else if (total > list.length) out.list_note = `"items" is a part of the list: ${list.length} of ${total}. The employee sees the rest in the card.`
    const main = mainRecord(tool, data as Json, args)
    if (main) {
      out.main = tidy(main.record, lang)
      out.main_is = main.is
    }
    if (tool === 'schedule' && total <= items.length) out.late_and_critical = items.filter((i) => i.late && i.is_critical).length
    // Маленькая модель путала даты соседних совещаний: ближайшее — отдельно, остальные коротко
    if (tool === 'meetings' && args.when === 'upcoming' && list.length > 0) {
      if (list.length > 1) out.later = list.slice(1, 5).map(({ key, when, title }) => ({ key, when, title }))
      delete out.items
      delete out.list_note
    }
  }
  if (tool === 'place') {
    if ((out.furniture as Json | undefined)?.rooms === 0) delete out.furniture
    delete out.notes
  }
  return out
}
