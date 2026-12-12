import { tr } from '@/lib/tr'
import { queryOptions } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'

export const TASK_TYPE_LABELS = {
  task: tr('Задача'),
  punch: tr('Замечание'),
  rfi: 'RFI',
  action_item: tr('Поручение'),
  issue: tr('Проблема'),
  constraint: tr('Ограничение'),
} as const

export const PRIORITY_LABELS = {
  low: tr('Низкий'),
  normal: tr('Обычный'),
  high: tr('Высокий'),
  critical: tr('Критичный'),
} as const
export type Priority = keyof typeof PRIORITY_LABELS

export type StatusCategory = 'backlog' | 'todo' | 'in_progress' | 'blocked' | 'review' | 'done' | 'cancelled'

export const TASK_FILTERS = ['open', 'mine', 'reported', 'overdue', 'blocked', 'unassigned', 'done', 'all'] as const
export type TaskFilter = (typeof TASK_FILTERS)[number]

export const TASK_FILTER_LABELS: Record<TaskFilter, string> = {
  open: tr('Открытые'),
  mine: tr('Мои'),
  reported: tr('Я автор'),
  overdue: tr('Просроченные'),
  blocked: tr('Заблокированные'),
  unassigned: tr('Без исполнителя'),
  done: tr('Закрытые'),
  all: tr('Все'),
}

/** Статусные категории → стили бейджа (цвет + текст, не только цвет). */
export const CATEGORY_STYLES: Record<StatusCategory, string> = {
  backlog: 'bg-muted text-muted-foreground',
  todo: 'bg-slate-500/10 text-slate-700 dark:text-slate-300',
  in_progress: 'bg-blue-500/10 text-blue-700 dark:text-blue-300',
  blocked: 'bg-red-500/10 text-red-700 dark:text-red-300',
  review: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  done: 'bg-green-500/10 text-green-700 dark:text-green-300',
  cancelled: 'bg-muted text-muted-foreground line-through',
}

/** Быстрые виды, которые показываются вкладками; blocked/unassigned остаются для старых ссылок и сводки. */
export const TASK_VIEW_TABS = ['open', 'mine', 'reported', 'overdue', 'done', 'all'] as const satisfies readonly TaskFilter[]

export const TASK_SORTS = ['created', 'updated', 'due', 'start', 'priority', 'status', 'key', 'title'] as const
export type TaskSort = (typeof TASK_SORTS)[number]
export const TASK_SORT_LABELS: Record<TaskSort, string> = {
  created: tr('По дате создания'),
  updated: tr('По последнему изменению'),
  due: tr('По сроку'),
  start: tr('По дате начала'),
  priority: tr('По приоритету'),
  status: tr('По статусу'),
  key: tr('По номеру'),
  title: tr('По названию'),
}
/** Направление по умолчанию: свежие и важные сверху, ближайшие сроки и номера — по возрастанию. */
export const SORT_DEFAULT_DIR: Record<TaskSort, 'asc' | 'desc'> = {
  created: 'desc',
  updated: 'desc',
  due: 'asc',
  start: 'asc',
  priority: 'desc',
  status: 'asc',
  key: 'asc',
  title: 'asc',
}

export const DUE_FILTERS = ['overdue', 'today', 'week', 'month', 'none'] as const
export type DueFilter = (typeof DUE_FILTERS)[number]
export const DUE_FILTER_LABELS: Record<DueFilter, string> = {
  overdue: tr('Просрочены'),
  today: tr('Сегодня'),
  week: tr('В ближайшие 7 дней'),
  month: tr('В ближайшие 30 дней'),
  none: tr('Без срока'),
}

export const TASK_GROUPS = ['none', 'status', 'assignee', 'discipline', 'location', 'priority'] as const
export type TaskGroup = (typeof TASK_GROUPS)[number]
export const TASK_GROUP_LABELS: Record<TaskGroup, string> = {
  none: tr('Без группировки'),
  status: tr('По статусу'),
  assignee: tr('По исполнителю'),
  discipline: tr('По дисциплине'),
  location: tr('По локации'),
  priority: tr('По приоритету'),
}

/** Параметры списка: всё, кроме группировки, влияет на запрос. Живут в URL. */
export interface TaskListParams {
  filter: TaskFilter
  discipline: string // 'any' | uuid и/или 'none' через запятую
  /** id выбранного направления и его потомков (считает вызывающий по дереву направлений) */
  disciplineIds?: string[]
  location: string // 'any' | 'none' | путь узла (K2.S1): задачи этого узла и всех вложенных
  sort: TaskSort
  dir: 'asc' | 'desc'
  tag?: string
  /** Поиск по названию и номеру */
  q?: string
  /** id статусов */
  statuses?: string[]
  /** id исполнителей; 'none' — без исполнителя */
  assignees?: string[]
  reporters?: string[]
  priorities?: string[]
  types?: string[]
  due?: DueFilter
}

/** Сколько строк списка грузим за раз; если пришло ровно столько — говорим, что показаны не все. */
export const TASK_LIST_LIMIT = 500

const ID_RE = /^[0-9a-f-]{36}$/i

/** Текст поиска для or-фильтра PostgREST: без запятых, скобок и подстановочных знаков. */
export function cleanSearch(q: string | undefined): string {
  return (q ?? '').replace(/[,()*%\\"':]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + days)
  return d.toLocaleDateString('sv')
}

/** Цвет дисциплины (имя из disciplines.color) → классы бейджа. Строки статичны, чтобы их видел Tailwind. */
export const DISCIPLINE_STYLES: Record<string, string> = {
  sky: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  amber: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  teal: 'bg-teal-500/10 text-teal-700 dark:text-teal-300',
  blue: 'bg-blue-500/10 text-blue-700 dark:text-blue-300',
  orange: 'bg-orange-500/10 text-orange-700 dark:text-orange-300',
  violet: 'bg-violet-500/10 text-violet-700 dark:text-violet-300',
}
export const DEFAULT_DISCIPLINE_STYLE = 'bg-muted text-muted-foreground'

const TASK_COLUMNS =
  'id, key, number, type, title, description, workflow_id, status_id, status_category, priority, due_date, planned_start, need_by_date, estimate_hours, spent_hours, reporter_id, assignee_id, organization_id, discipline_id, location_id, location_path, tags, visibility, blocked_reason_code, blocked_comment, version, created_at, updated_at, ' +
  'status:workflow_statuses!status_id(id, name, category), ' +
  'assignee:users!assignee_id(id, full_name), reporter:users!reporter_id(id, full_name), organization:organizations(id, name), ' +
  'discipline:disciplines(id, code, name, color), parent_id, ' +
  // все места задачи (главное — первое); задача может быть на нескольких помещениях или этажах
  'places:task_locations(location_id, location_path, sort)'

/** Параметры списка задач по умолчанию — для ссылок из других разделов. */
export const DEFAULT_TASK_SEARCH = {
  filter: 'open',
  discipline: 'any',
  location: 'any',
  sort: 'created',
  dir: 'desc',
  group: 'none',
  view: 'list',
} as const

export function todayISO(): string {
  return new Date().toLocaleDateString('sv') // YYYY-MM-DD в локальной таймзоне
}

export function isOverdue(t: { due_date: string | null; status_category: string }): boolean {
  return !!t.due_date && t.due_date < todayISO() && t.status_category !== 'done' && t.status_category !== 'cancelled'
}

export const tasksQuery = (projectId: string, params: TaskListParams, userId: string) =>
  queryOptions({
    queryKey: ['tasks', projectId, params, userId],
    queryFn: async () => {
      const byPlace = params.location !== 'any' && params.location !== 'none' && /^[A-Z0-9_.]+$/.test(params.location)
      // по месту ищем среди всех мест задачи: !inner оставляет задачи, у которых хоть одно место в выбранном поддереве
      let q = supabase
        .from('tasks')
        .select(byPlace ? `${TASK_COLUMNS}, place_filter:task_locations!inner(location_path)` : TASK_COLUMNS)
        .eq('project_id', projectId)
        .is('deleted_at', null)
      const open = '(done,cancelled)'
      if (params.discipline !== 'any') {
        // выбранные направления + все их поднаправления; 'none' — задачи без направления
        const withNone = params.discipline.split(',').includes('none')
        const ids = (params.disciplineIds ?? []).filter((x) => ID_RE.test(x))
        if (withNone && ids.length) q = q.or(`discipline_id.is.null,discipline_id.in.(${ids.join(',')})`)
        else if (withNone) q = q.is('discipline_id', null)
        else q = q.in('discipline_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])
      }
      if (params.location === 'none') q = q.is('location_id', null)
      else if (byPlace) {
        // поддерево: сам узел или любой вложенный (путь содержит только [A-Z0-9_.], значит, безопасен для or-фильтра)
        q = q.or(`location_path.eq.${params.location},location_path.like.${params.location}.*`, { referencedTable: 'place_filter' })
      }
      if (params.tag) q = q.contains('tags', [params.tag])

      const search = cleanSearch(params.q)
      if (search) q = q.or(`title.ilike.*${search}*,key.ilike.*${search}*`)

      const statuses = (params.statuses ?? []).filter((x) => ID_RE.test(x))
      if (statuses.length) q = q.in('status_id', statuses)

      const assignees = (params.assignees ?? []).filter((x) => ID_RE.test(x))
      if (params.assignees?.includes('none')) {
        q = assignees.length ? q.or(`assignee_id.is.null,assignee_id.in.(${assignees.join(',')})`) : q.is('assignee_id', null)
      } else if (assignees.length) q = q.in('assignee_id', assignees)

      const reporters = (params.reporters ?? []).filter((x) => ID_RE.test(x))
      if (reporters.length) q = q.in('reporter_id', reporters)

      const priorities = (params.priorities ?? []).filter((x) => x in PRIORITY_LABELS)
      if (priorities.length) q = q.in('priority', priorities)

      const types = (params.types ?? []).filter((x) => x in TASK_TYPE_LABELS)
      if (types.length) q = q.in('type', types)

      const today = todayISO()
      switch (params.due) {
        case 'overdue':
          q = q.lt('due_date', today).not('status_category', 'in', open)
          break
        case 'today':
          q = q.eq('due_date', today)
          break
        case 'week':
          q = q.gte('due_date', today).lte('due_date', addDays(today, 6))
          break
        case 'month':
          q = q.gte('due_date', today).lte('due_date', addDays(today, 29))
          break
        case 'none':
          q = q.is('due_date', null)
          break
      }

      switch (params.filter) {
        case 'open':
          q = q.not('status_category', 'in', open)
          break
        case 'mine':
          q = q.eq('assignee_id', userId).not('status_category', 'in', open)
          break
        case 'reported':
          q = q.eq('reporter_id', userId)
          break
        case 'overdue':
          q = q.lt('due_date', todayISO()).not('status_category', 'in', open)
          break
        case 'blocked':
          q = q.eq('status_category', 'blocked')
          break
        case 'unassigned':
          q = q.is('assignee_id', null).not('status_category', 'in', open)
          break
        case 'done':
          q = q.in('status_category', ['done', 'cancelled'])
          break
      }
      // Сортировка на сервере; number — запасной критерий (задачи из одной транзакции имеют одинаковый created_at)
      const asc = params.dir === 'asc'
      switch (params.sort) {
        case 'due':
          q = q.order('due_date', { ascending: asc, nullsFirst: false }).order('priority_rank')
          break
        case 'priority':
          q = q.order('priority_rank', { ascending: asc }).order('due_date', { ascending: true, nullsFirst: false })
          break
        case 'status':
          q = q.order('status_rank', { ascending: asc }).order('priority_rank')
          break
        case 'key':
          q = q.order('number', { ascending: asc })
          break
        case 'updated':
          q = q.order('updated_at', { ascending: asc })
          break
        case 'start':
          q = q.order('planned_start', { ascending: asc, nullsFirst: false }).order('due_date', { ascending: true, nullsFirst: false })
          break
        case 'title':
          q = q.order('title', { ascending: asc })
          break
        default:
          q = q.order('created_at', { ascending: asc })
      }
      const { data, error } = await q.order('number', { ascending: false }).limit(TASK_LIST_LIMIT)
      if (error) throw error
      return withSubtaskInfo(data as unknown as BaseTaskRow[])
    },
  })

export interface TaskSummary {
  open: number
  mine: number
  overdue: number
  blocked: number
  unassigned: number
}

/** Сводка по открытым задачам проекта для строки над списком — не зависит от фильтров. */
export const taskSummaryQuery = (projectId: string, userId: string) =>
  queryOptions({
    queryKey: ['tasks', projectId, 'summary', userId],
    queryFn: async (): Promise<TaskSummary> => {
      const base = () =>
        supabase
          .from('tasks')
          .select('id', { count: 'exact', head: true })
          .eq('project_id', projectId)
          .is('deleted_at', null)
          .not('status_category', 'in', '(done,cancelled)')
      const results = await Promise.all([
        base(),
        base().eq('assignee_id', userId),
        base().lt('due_date', todayISO()),
        base().eq('status_category', 'blocked'),
        base().is('assignee_id', null),
      ])
      const [open, mine, overdue, blocked, unassigned] = results.map((r) => {
        if (r.error) throw r.error
        return r.count ?? 0
      })
      return { open: open!, mine: mine!, overdue: overdue!, blocked: blocked!, unassigned: unassigned! }
    },
  })

/** Все теги задач проекта — для фильтра «Тег» и подсказок в карточке. */
export const projectTagsQuery = (projectId: string) =>
  queryOptions({
    queryKey: ['tasks', projectId, 'tags'],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tasks')
        .select('tags')
        .eq('project_id', projectId)
        .is('deleted_at', null)
        .not('tags', 'eq', '{}')
        .limit(1000)
      if (error) throw error
      const counts = new Map<string, number>()
      for (const r of data) for (const t of r.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1)
      return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag, n]) => ({ tag, n }))
    },
  })

export const taskByKeyQuery = (key: string) =>
  queryOptions({
    queryKey: ['task', key],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tasks')
        .select(TASK_COLUMNS)
        .eq('key', key)
        .is('deleted_at', null)
        .maybeSingle()
      if (error) throw error
      if (!data) return null
      return (await withSubtaskInfo([data as unknown as BaseTaskRow]))[0]
    },
  })

/**
 * Дополняет строки сводкой по подзадачам (сколько выполнено из скольких) и данными родителя.
 * Отдельные запросы вместо встраивания: самоссылка `tasks → tasks` неоднозначна для PostgREST.
 */
async function withSubtaskInfo(rows: BaseTaskRow[]): Promise<TaskRow[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const parentIds = [...new Set(rows.map((r) => r.parent_id).filter((x): x is string => !!x))]

  const [children, parents, badgeRows] = await Promise.all([
    supabase.from('tasks').select('parent_id, status_category').in('parent_id', ids).is('deleted_at', null),
    parentIds.length
      ? supabase.from('tasks').select('id, key, title').in('id', parentIds)
      : Promise.resolve({ data: [] as { id: string; key: string; title: string }[], error: null }),
    supabase.rpc('task_badges', { p_tasks: ids }),
  ])
  if (children.error) throw children.error
  if (parents.error) throw parents.error
  // значки — украшение: если сводка не загрузилась, список всё равно показываем
  const badges = new Map((badgeRows.data ?? []).map((b) => [b.task_id, b]))

  const stats = new Map<string, { total: number; done: number }>()
  for (const c of children.data ?? []) {
    if (c.status_category === 'cancelled') continue // отменённые не считаются
    const s = stats.get(c.parent_id!) ?? { total: 0, done: 0 }
    s.total += 1
    if (c.status_category === 'done') s.done += 1
    stats.set(c.parent_id!, s)
  }
  const parentById = new Map((parents.data ?? []).map((p) => [p.id, p]))

  return rows.map((r) => ({
    ...r,
    parent: r.parent_id ? (parentById.get(r.parent_id) ?? null) : null,
    subtask_stats: stats.get(r.id) ?? { total: 0, done: 0 },
    badges: badges.get(r.id) ?? EMPTY_BADGES,
  }))
}

export interface TaskBadges {
  checklist_total: number
  checklist_done: number
  attachments: number
  comments: number
  documents: number
}
const EMPTY_BADGES: TaskBadges = { checklist_total: 0, checklist_done: 0, attachments: 0, comments: 0, documents: 0 }

export interface SubtaskRow {
  id: string
  key: string
  title: string
  status_category: StatusCategory
  status: { name: string; category: StatusCategory } | null
  assignee: { full_name: string } | null
}

export const subtasksQuery = (parentId: string) =>
  queryOptions({
    queryKey: ['subtasks', parentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tasks')
        .select('id, key, title, status_category, status:workflow_statuses!status_id(name, category), assignee:users!assignee_id(full_name)')
        .eq('parent_id', parentId)
        .is('deleted_at', null)
        .order('number')
      if (error) throw error
      return data as unknown as SubtaskRow[]
    },
  })

export interface TaskRow extends BaseTaskRow {
  parent: { id: string; key: string; title: string } | null
  subtask_stats: { total: number; done: number }
  badges: TaskBadges
}

interface BaseTaskRow {
  id: string
  parent_id: string | null
  key: string
  type: keyof typeof TASK_TYPE_LABELS
  title: string
  description: unknown
  workflow_id: string
  status_id: string
  status_category: StatusCategory
  priority: Priority
  due_date: string | null
  planned_start: string | null
  need_by_date: string | null
  estimate_hours: number | null
  spent_hours: number | null
  reporter_id: string
  assignee_id: string | null
  organization_id: string | null
  visibility: 'internal' | 'external'
  blocked_reason_code: string | null
  blocked_comment: string | null
  version: number
  created_at: string
  updated_at: string
  status: { id: string; name: string; category: StatusCategory } | null
  assignee: { id: string; full_name: string } | null
  reporter: { id: string; full_name: string } | null
  organization: { id: string; name: string } | null
  discipline_id: string | null
  discipline: { id: string; code: string; name: string; color: string | null } | null
  tags: string[]
  number: number
  location_id: string | null
  location_path: string | null
  /** Все места задачи, главное (location_id) — с sort = 0 */
  places?: TaskPlace[]
}

export interface TaskPlace {
  location_id: string
  location_path: string
  sort: number
}

/** Места задачи по порядку: главное первым. Для старых строк без списка — одно главное место. */
export function taskPlaceIds(t: Pick<TaskRow, 'location_id' | 'places'>): string[] {
  const list = [...(t.places ?? [])].sort((a, b) => a.sort - b.sort).map((p) => p.location_id)
  if (list.length) return list
  return t.location_id ? [t.location_id] : []
}

/** Пути всех мест задачи по порядку (главное первым). */
export function taskPlacePaths(t: Pick<TaskRow, 'location_path' | 'places'>): string[] {
  const list = [...(t.places ?? [])].sort((a, b) => a.sort - b.sort).map((p) => p.location_path)
  if (list.length) return list
  return t.location_path ? [t.location_path] : []
}

/** Все места задачи целиком (первое станет главным). Пустой список снимает место. */
export async function setTaskLocations(taskId: string, locationIds: string[]): Promise<void> {
  const { error } = await supabase.rpc('set_task_locations', { p_task: taskId, p_locations: locationIds })
  if (error) throw error
}

/** Статусы и переходы workflow по умолчанию (небольшой справочник — грузим целиком). */
export const workflowQuery = queryOptions({
  queryKey: ['workflow'],
  staleTime: 5 * 60_000,
  queryFn: async () => {
    const [statuses, transitions] = await Promise.all([
      supabase.from('workflow_statuses').select('id, workflow_id, code, name, category, sort').order('sort'),
      supabase
        .from('workflow_transitions')
        .select('id, workflow_id, from_status_id, to_status_id, name, required_permission, requires_reason, requires_comment'),
    ])
    if (statuses.error) throw statuses.error
    if (transitions.error) throw transitions.error
    return { statuses: statuses.data, transitions: transitions.data }
  },
})

export const reasonCodesQuery = queryOptions({
  queryKey: ['reason-codes'],
  staleTime: 5 * 60_000,
  queryFn: async () => {
    const { data, error } = await supabase
      .from('reason_codes')
      .select('code, name, category')
      .eq('is_active', true)
      .order('name')
    if (error) throw error
    return data
  },
})

export async function createTask(input: {
  projectId: string
  title: string
  assigneeId?: string | null
  dueDate?: string | null
  type?: keyof typeof TASK_TYPE_LABELS
  disciplineId?: string | null
  locationId?: string | null
  /** Ответственная организация (например, подрядчик, которому адресована заметка) */
  organizationId?: string | null
  /** Родительская задача — создаётся подзадача (наследует направление, локацию и видимость) */
  parentId?: string | null
}): Promise<{ id: string; key: string }> {
  const { data, error } = await supabase.rpc('create_task', {
    p_project: input.projectId,
    p_title: input.title,
    p_type: input.type ?? 'task',
    p_assignee: input.assigneeId ?? undefined,
    p_due_date: input.dueDate ?? undefined,
    p_discipline: input.disciplineId ?? undefined,
    p_location: input.locationId ?? undefined,
    p_organization: input.organizationId ?? undefined,
    p_parent: input.parentId ?? undefined,
  })
  if (error) throw error
  return data
}

/** Стереть задачу вместе с подзадачами (право task.delete). Возвращает, сколько задач удалено. */
export async function deleteTask(id: string): Promise<number> {
  const { data, error } = await supabase.rpc('task_delete', { p_id: id })
  if (error) throw error
  return data
}

export class TransitionError extends Error {
  code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

export const TRANSITION_ERROR_TEXT: Record<string, string> = {
  reason_required: tr('Выберите причину.'),
  comment_required: tr('Добавьте комментарий.'),
  transition_not_allowed: tr('Из этого статуса такой переход недоступен. Обновите страницу.'),
  task_not_found: tr('Задача не найдена или у вас нет к ней доступа.'),
  subtasks_open: tr('Сначала закройте все подзадачи.'),
}

export async function transitionTask(input: {
  taskId: string
  toStatusId: string
  reasonCode?: string
  comment?: string
}): Promise<void> {
  const { error } = await supabase.rpc('transition_task', {
    p_task: input.taskId,
    p_to_status: input.toStatusId,
    p_reason_code: input.reasonCode ?? undefined,
    p_comment: input.comment ?? undefined,
  })
  if (error) throw new TransitionError(error.code === '42501' ? 'forbidden' : error.message)
}

export type TaskPatch = Partial<{
  title: string
  /** Документ Tiptap (JSON); null — описание очищено */
  description: unknown
  priority: Priority
  assignee_id: string | null
  due_date: string | null
  planned_start: string | null
  need_by_date: string | null
  estimate_hours: number | null
  spent_hours: number | null
  discipline_id: string | null
  location_id: string | null
  tags: string[]
}>

export async function updateTask(id: string, patch: TaskPatch): Promise<void> {
  const { data, error } = await supabase.from('tasks').update(patch as never).eq('id', id).select('id')
  if (error) throw error
  // RLS молча отфильтровывает чужие строки — считаем это отказом
  if (!data || data.length === 0) throw new Error('forbidden')
}
