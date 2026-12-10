import { tr } from '@/lib/tr'
import { queryOptions } from '@tanstack/react-query'
import type { JSONContent } from '@tiptap/react'
import { fetchAll } from '@/lib/fetch-all'
import { supabase } from '@/lib/supabase'
import type { SchemeOption } from '@/features/inspections/api'
import type { SchemeSource } from '@/features/inspections/scheme-image'
import { locationLabel, type LocationRow } from '@/features/locations/api'

export interface NoteFile {
  id: string
  name: string
  mime: string
  size_bytes: number
  storage_key: string
  status: string
  /** `thumb: true` — рядом лежит уменьшенная копия `<ключ>.thumb.jpg` (см. features/documents/thumbs) */
  meta?: { thumb?: boolean } | null
}

/** Заметка с площадки: комментарий к месту + адресат, статус и связь с задачей (таблица field_notes). */
export interface NoteRow {
  comment_id: string
  status: 'open' | 'done'
  created_at: string
  resolved_at: string | null
  location_id: string
  task_id: string | null
  author_id: string
  addressee_user_id: string | null
  addressee_org_id: string | null
  comment: { body_text: string; edited_at: string | null; visibility: 'internal' | 'external'; attachments: { file: NoteFile | null }[] } | null
  scheme_x: number | null
  scheme_y: number | null
  scheme_file: { storage_key: string; mime: string } | null
  scheme_version: { file: { storage_key: string; mime: string } | null; preview: { storage_key: string; mime: string } | null } | null
  author: { id: string; full_name: string } | null
  addressee: { id: string; full_name: string } | null
  org: { id: string; name: string } | null
  task: { key: string } | null
}

const NOTE_COLUMNS =
  'comment_id, status, created_at, resolved_at, location_id, task_id, author_id, addressee_user_id, addressee_org_id, ' +
  'comment:comments!comment_id(body_text, edited_at, visibility, attachments(file:files(id, name, mime, size_bytes, storage_key, status, meta))), ' +
  'scheme_x, scheme_y, scheme_file:files!scheme_file_id(storage_key, mime), scheme_version:document_versions!scheme_version_id(file:files!file_id(storage_key, mime), preview:files!preview_file_id(storage_key, mime)), ' +
  'author:users!author_id(id, full_name), addressee:users!addressee_user_id(id, full_name), org:organizations!addressee_org_id(id, name), task:tasks!task_id(key)'

/** Одна заметка по id (id комментария). Нет такой или нет доступа — null. */
export const noteQuery = (projectId: string, id: string) =>
  queryOptions({
    queryKey: ['notes', projectId, 'one', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('field_notes').select(NOTE_COLUMNS).eq('project_id', projectId).eq('comment_id', id).maybeSingle()
      if (error) throw error
      const row = data as unknown as NoteRow | null
      return row?.comment ? row : null
    },
  })

/** Все заметки проекта, новые сверху. Фильтры и статистика считаются на странице: их сотни, а не десятки тысяч. */
export const notesQuery = (projectId: string) =>
  queryOptions({
    queryKey: ['notes', projectId],
    queryFn: async () =>
      (
        await fetchAll<NoteRow>((from, to) =>
          supabase.from('field_notes').select(NOTE_COLUMNS).eq('project_id', projectId).order('created_at', { ascending: false }).range(from, to),
        )
      ).filter((n) => n.comment),
  })

/** Кому адресована заметка: сотруднику либо подрядчику (организации), либо никому. Пустая строка — вид выбран, человек ещё нет. */
export interface Addressee {
  user: string | null
  org: string | null
}
export const NO_ADDRESSEE: Addressee = { user: null, org: null }

/** Адресат выбран полностью (вид «никому» тоже полный; «сотруднику» без человека — нет). */
export const addresseeReady = (a: Addressee) => a.user !== '' && a.org !== ''

/** Значение для RPC: пустой выбор превращается в «никому». */
export const addresseeIds = (a: Addressee): { user: string | null; org: string | null } => ({ user: a.user || null, org: a.org || null })

export function notePhotos(n: NoteRow): NoteFile[] {
  return (n.comment?.attachments ?? []).map((a) => a.file).filter((f): f is NoteFile => !!f && f.mime.startsWith('image/') && f.status === 'ready')
}

/** Адресат, как его показывать: «Иванов И.» или «ООО Подряд». Пусто — заметка ни для кого. */
export function noteAddresseeName(n: NoteRow): string | null {
  return n.addressee?.full_name ?? n.org?.name ?? null
}

/** Точка заметки на схеме места: какая схема (файл или версия чертежа) и где на ней (доли ширины и высоты, 0–1). */
export interface NotePoint {
  fileId: string | null
  versionId: string | null
  x: number
  y: number
  /** Только для показа в форме (миниатюра с точкой): сама схема и её название; на сервер не уходит */
  source?: SchemeSource
  title?: string
}

export async function registerNote(input: { commentId: string; userId: string | null; orgId: string | null; taskId?: string | null; point?: NotePoint | null }): Promise<void> {
  const { error } = await supabase.rpc('register_field_note', {
    p_comment: input.commentId,
    p_user: (input.userId ?? undefined) as never,
    p_org: (input.orgId ?? undefined) as never,
    p_task: (input.taskId ?? undefined) as never,
    p_scheme_file: (input.point?.fileId ?? undefined) as never,
    p_scheme_version: (input.point?.versionId ?? undefined) as never,
    p_x: (input.point?.x ?? undefined) as never,
    p_y: (input.point?.y ?? undefined) as never,
  })
  if (error) throw error
}

/** Схемы, на которых можно поставить точку: только самого места (комната — своя и типа номера), без схемы вышестоящего узла. */
export const ownSchemes = (options: SchemeOption[]): SchemeOption[] => options.filter((o) => o.source !== 'parent')

/** Схема, на которой отмечена точка заметки: файл-изображение или чертёж (сам файл версии либо его предпросмотр). */
export function noteScheme(n: NoteRow): SchemeSource | null {
  if (n.scheme_x === null || n.scheme_y === null) return null
  if (n.scheme_file) return { storageKey: n.scheme_file.storage_key, mime: n.scheme_file.mime }
  const v = n.scheme_version
  const use = v?.file && (v.file.mime === 'application/pdf' || v.file.mime.startsWith('image/')) ? v.file : v?.preview
  return use ? { storageKey: use.storage_key, mime: use.mime } : null
}

/** Текст заметки как документ комментария: один абзац, переносы строк остаются внутри текста. */
export function noteDoc(text: string): JSONContent {
  const t = text.trim()
  return t ? { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] } : { type: 'doc', content: [{ type: 'paragraph' }] }
}

/** Сколько автор может править заметку после создания. Ограничение проверяет и база (comments_before_write). */
export const NOTE_EDIT_WINDOW_MS = 60 * 60 * 1000

/** Сколько миллисекунд ещё можно править заметку; 0 — время вышло. */
export const noteEditLeftMs = (createdAt: string, now = Date.now()) => Math.max(0, new Date(createdAt).getTime() + NOTE_EDIT_WINDOW_MS - now)

/** Новый текст заметки: правит только автор и только первый час. */
export async function updateNoteText(commentId: string, text: string): Promise<void> {
  const { data, error } = await supabase.from('comments').update({ body: noteDoc(text) } as never).eq('id', commentId).select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('forbidden')
}

/** Перевыбрать место заметки (автор, первый час). Фото переезжают вместе с ней, точка на схеме старого места снимается. */
export async function setNoteLocation(commentId: string, locationId: string): Promise<void> {
  const { error } = await supabase.rpc('set_field_note_location', { p_comment: commentId, p_location: locationId })
  if (error) throw error
}

export async function linkNoteTask(commentId: string, taskId: string): Promise<void> {
  const { error } = await supabase.rpc('link_field_note_task', { p_comment: commentId, p_task: taskId })
  if (error) throw error
}

export async function setNoteStatus(commentId: string, done: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_field_note_status', { p_comment: commentId, p_done: done })
  if (error) throw error
}

export async function setNoteAddressee(commentId: string, userId: string | null, orgId: string | null): Promise<void> {
  const { error } = await supabase.rpc('set_field_note_addressee', {
    p_comment: commentId,
    p_user: (userId ?? undefined) as never,
    p_org: (orgId ?? undefined) as never,
  })
  if (error) throw error
}

// ---------------------------------------------------------------------------
// Фильтры
// ---------------------------------------------------------------------------

export const NOTE_FILTERS = ['open', 'mine', 'reported', 'stale', 'done', 'all'] as const
export type NoteFilter = (typeof NOTE_FILTERS)[number]

export const NOTE_FILTER_LABELS: Record<NoteFilter, string> = {
  open: tr('Открытые'),
  mine: tr('Мне'),
  reported: tr('Мои'),
  stale: tr('Висят долго'),
  done: tr('Закрытые'),
  all: tr('Все'),
}

export const NOTE_PERIODS = ['all', '7', '30', 'custom'] as const
export type NotePeriod = (typeof NOTE_PERIODS)[number]
export const NOTE_PERIOD_LABELS: Record<NotePeriod, string> = {
  all: tr('За всё время'),
  '7': tr('За 7 дней'),
  '30': tr('За 30 дней'),
  custom: tr('Свой период'),
}

/** Открытая заметка «висит долго», если ей больше этого числа дней. */
export const STALE_DAYS = 7

export interface NoteParams {
  filter: NoteFilter
  /** 'any' | 'none' (без адресата-организации) | id организации */
  org: string
  /** 'any' | 'none' | id сотрудника-адресата */
  who: string
  /** 'any' | id автора */
  author: string
  /** 'any' | id места: заметки этого места и всех вложенных */
  location: string
  period: NotePeriod
  /** Свой период (period = 'custom'): даты ГГГГ-ММ-ДД включительно; пусто — без границы */
  from: string
  to: string
  photo: boolean
  q: string
}

export const DEFAULT_NOTE_PARAMS: NoteParams = { filter: 'open', org: 'any', who: 'any', author: 'any', location: 'any', period: 'all', from: '', to: '', photo: false, q: '' }

/** Начало дня ГГГГ-ММ-ДД по местному времени, в миллисекундах. */
const dayStart = (iso: string) => new Date(`${iso}T00:00:00`).getTime()

const DAY = 86_400_000

export interface NoteContext {
  me: string
  myOrg: string | null
  now: number
  locations: LocationRow[]
}

const underPath = (path: string, root: string) => path === root || path.startsWith(`${root}.`)

/** Условия фильтров, кроме статуса: на них опирается и статистика (она показывает и открытые, и закрытые). */
export function matchesScope(n: NoteRow, p: NoteParams, ctx: NoteContext): boolean {
  if (p.org === 'none' ? n.addressee_org_id !== null : p.org !== 'any' && n.addressee_org_id !== p.org) return false
  if (p.who === 'none' ? n.addressee_user_id !== null : p.who !== 'any' && n.addressee_user_id !== p.who) return false
  if (p.author !== 'any' && n.author_id !== p.author) return false
  const created = new Date(n.created_at).getTime()
  if (p.period === 'custom') {
    if (p.from && created < dayStart(p.from)) return false
    if (p.to && created >= dayStart(p.to) + DAY) return false
  } else if (p.period !== 'all' && ctx.now - created > Number(p.period) * DAY) return false
  if (p.photo && notePhotos(n).length === 0) return false
  if (p.location !== 'any') {
    const root = ctx.locations.find((l) => l.id === p.location)
    const loc = ctx.locations.find((l) => l.id === n.location_id)
    if (!root || !loc || !underPath(loc.path, root.path)) return false
  }
  const q = p.q.trim().toLowerCase()
  if (q) {
    const hay = `${n.comment?.body_text ?? ''} ${noteAddresseeName(n) ?? ''} ${n.author?.full_name ?? ''} ${n.task?.key ?? ''} ${locationLabel(ctx.locations.find((l) => l.id === n.location_id)?.path, ctx.locations)}`.toLowerCase()
    if (!hay.includes(q)) return false
  }
  return true
}

export function isStale(n: NoteRow, now: number): boolean {
  return n.status === 'open' && now - new Date(n.created_at).getTime() > STALE_DAYS * DAY
}

export function matchesStatus(n: NoteRow, filter: NoteFilter, ctx: NoteContext): boolean {
  switch (filter) {
    case 'open':
      return n.status === 'open'
    case 'done':
      return n.status === 'done'
    case 'reported':
      return n.author_id === ctx.me
    case 'mine':
      return n.status === 'open' && (n.addressee_user_id === ctx.me || (!!ctx.myOrg && n.addressee_org_id === ctx.myOrg))
    case 'stale':
      return isStale(n, ctx.now)
    default:
      return true
  }
}

/** Сколько условий кроме статуса включено: число на кнопке «Фильтры» на телефоне. */
export function activeScopeCount(p: NoteParams): number {
  return [p.org !== 'any', p.who !== 'any', p.author !== 'any', p.location !== 'any', p.period !== 'all', p.photo].filter(Boolean).length
}

// ---------------------------------------------------------------------------
// Статистика
// ---------------------------------------------------------------------------

export interface BarStat {
  key: string
  label: string
  open: number
  done: number
}

export interface NoteStats {
  total: number
  open: number
  done: number
  stale: number
  created7: number
  closed7: number
  withPhoto: number
  /** среднее время от создания до закрытия, часы; null — закрытых нет */
  avgCloseHours: number | null
  byAddressee: BarStat[]
  byFloor: BarStat[]
  byAuthor: BarStat[]
  /** последние 14 дней: сколько создано и закрыто в каждый день (от старых к новым) */
  byDay: { date: string; created: number; closed: number }[]
}

function dayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function bump(map: Map<string, BarStat>, key: string, label: string, status: 'open' | 'done') {
  const row = map.get(key) ?? { key, label, open: 0, done: 0 }
  row[status] += 1
  map.set(key, row)
}

const byTotal = (a: BarStat, b: BarStat) => b.open + b.done - (a.open + a.done) || b.open - a.open || a.label.localeCompare(b.label)

/** Этаж, к которому относится место: само место, если это этаж, иначе ближайший этаж выше по дереву. */
export function floorOf(locationId: string, byId: Map<string, LocationRow>): LocationRow | null {
  let cur = byId.get(locationId) ?? null
  for (let i = 0; cur && i < 20; i++) {
    if (cur.kind === 'floor') return cur
    cur = cur.parent_id ? (byId.get(cur.parent_id) ?? null) : null
  }
  return null
}

export function computeNoteStats(notes: NoteRow[], ctx: NoteContext): NoteStats {
  const byId = new Map(ctx.locations.map((l) => [l.id, l]))
  const addressee = new Map<string, BarStat>()
  const floors = new Map<string, BarStat>()
  const authors = new Map<string, BarStat>()
  const days = new Map<string, { date: string; created: number; closed: number }>()
  for (let i = 13; i >= 0; i--) {
    const k = dayKey(ctx.now - i * DAY)
    days.set(k, { date: k, created: 0, closed: 0 })
  }

  let open = 0
  let done = 0
  let stale = 0
  let created7 = 0
  let closed7 = 0
  let withPhoto = 0
  let closeMs = 0
  let closeCount = 0

  for (const n of notes) {
    const created = new Date(n.created_at).getTime()
    const resolved = n.resolved_at ? new Date(n.resolved_at).getTime() : null
    if (n.status === 'open') open += 1
    else done += 1
    if (isStale(n, ctx.now)) stale += 1
    if (ctx.now - created <= 7 * DAY) created7 += 1
    if (resolved !== null && ctx.now - resolved <= 7 * DAY) closed7 += 1
    if (notePhotos(n).length > 0) withPhoto += 1
    if (resolved !== null) {
      closeMs += Math.max(0, resolved - created)
      closeCount += 1
    }

    const who = n.org ? { key: `o:${n.org.id}`, label: n.org.name } : n.addressee ? { key: `u:${n.addressee.id}`, label: n.addressee.full_name } : { key: 'none', label: tr('Без адресата') }
    bump(addressee, who.key, who.label, n.status)
    const floor = floorOf(n.location_id, byId)
    bump(floors, floor?.id ?? 'none', floor ? locationLabel(floor.path, ctx.locations) : tr('Без этажа'), n.status)
    bump(authors, n.author_id, n.author?.full_name ?? '—', n.status)

    const c = days.get(dayKey(created))
    if (c) c.created += 1
    if (resolved !== null) {
      const r = days.get(dayKey(resolved))
      if (r) r.closed += 1
    }
  }

  return {
    total: notes.length,
    open,
    done,
    stale,
    created7,
    closed7,
    withPhoto,
    avgCloseHours: closeCount > 0 ? closeMs / closeCount / 3_600_000 : null,
    byAddressee: [...addressee.values()].sort(byTotal),
    byFloor: [...floors.values()].sort(byTotal),
    byAuthor: [...authors.values()].sort(byTotal),
    byDay: [...days.values()],
  }
}

/** «5 ч», «2,5 сут.» — как долго заметки в среднем ждут закрытия. */
export function fmtDuration(hours: number | null): string {
  if (hours === null) return '—'
  if (hours < 1) return tr('меньше часа')
  if (hours < 48) return tr('{{n}} ч', { n: Math.round(hours) })
  return tr('{{n}} сут.', { n: (Math.round((hours / 24) * 10) / 10).toLocaleString() })
}

export interface NearbyNotes {
  /** место, по которому искали (то, что выбрано в форме) */
  scope: LocationRow
  /** открытые заметки этого места, новые выше */
  open: NoteRow[]
  closed: number
}

/**
 * Похожие заметки: только те, что записаны ровно в выбранном месте. Заметка в комнате сравнивается с заметками этой комнаты,
 * заметка на этаже — с заметками самого этажа; соседние комнаты и этаж над/под комнатой почти наверняка не про то же самое.
 */
export function notesNearby(notes: NoteRow[], locations: LocationRow[], locationId: string | null): NearbyNotes | null {
  if (!locationId) return null
  const scope = locations.find((l) => l.id === locationId)
  if (!scope) return null
  const inScope = notes.filter((n) => n.location_id === scope.id)
  if (inScope.length === 0) return null
  const open = inScope
    .filter((n) => n.status === 'open')
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  return { scope, open, closed: inScope.length - open.length }
}
