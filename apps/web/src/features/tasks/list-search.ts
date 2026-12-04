import { z } from 'zod'
import { disciplineSubtreeIds, type DisciplineRow } from '@/features/disciplines/api'
import { DUE_FILTERS, TASK_FILTERS, TASK_GROUPS, TASK_SORTS, type TaskListParams } from '@/features/tasks/api'

/**
 * Всё состояние списка задач живёт в URL: ссылкой на отфильтрованный список можно поделиться.
 * Обязательные поля — те же, что в DEFAULT_TASK_SEARCH (по ним ссылаются другие разделы), новые — необязательные.
 * Списки значений пишутся через запятую: status=id1,id2.
 */
export const taskSearchSchema = z.object({
  filter: z.enum(TASK_FILTERS).catch('open'),
  discipline: z.string().catch('any'), // 'any' | id направлений через запятую (с поднаправлениями), 'none' — без направления
  location: z.string().catch('any'), // 'any' | 'none' | путь узла (K2.S1) — включая вложенные
  sort: z.enum(TASK_SORTS).catch('created'),
  dir: z.enum(['asc', 'desc']).catch('desc'),
  group: z.enum(TASK_GROUPS).catch('none'),
  view: z.enum(['list', 'board']).catch('list'), // календарь вынесен в отдельный раздел проекта
  tag: z.string().optional().catch(undefined),
  q: z.string().optional().catch(undefined),
  status: z.string().optional().catch(undefined),
  assignee: z.string().optional().catch(undefined), // id, 'none'
  reporter: z.string().optional().catch(undefined),
  priority: z.string().optional().catch(undefined),
  type: z.string().optional().catch(undefined),
  due: z.enum(DUE_FILTERS).optional().catch(undefined),
  // «Создать» в верхней панели: открыть нужную форму и убрать параметр из адреса
  create: z.enum(['task', 'template']).optional().catch(undefined),
})
export type TaskSearch = z.infer<typeof taskSearchSchema>

export const splitList = (s: string | undefined): string[] => (s && s !== 'any' ? s.split(',').filter(Boolean) : [])
export const joinList = (a: string[]): string | undefined => (a.length ? a.join(',') : undefined)

/** Фильтр по направлению включает поднаправления, поэтому нужно дерево направлений проекта. */
export function toListParams(s: TaskSearch, disciplines: DisciplineRow[]): TaskListParams {
  const disc = splitList(s.discipline)
  const ids = disc.filter((d) => d !== 'none')
  return {
    filter: s.filter,
    discipline: s.discipline,
    disciplineIds: ids.length ? [...new Set(ids.flatMap((id) => disciplineSubtreeIds(disciplines, id)))] : undefined,
    location: s.location,
    sort: s.sort,
    dir: s.dir,
    tag: s.tag,
    q: s.q,
    statuses: splitList(s.status),
    assignees: splitList(s.assignee),
    reporters: splitList(s.reporter),
    priorities: splitList(s.priority),
    types: splitList(s.type),
    due: s.due,
  }
}

/** Сброс всех фильтров (вид, сортировка и группировка остаются). */
export const CLEARED_FILTERS = {
  discipline: 'any',
  location: 'any',
  tag: undefined,
  q: undefined,
  status: undefined,
  assignee: undefined,
  reporter: undefined,
  priority: undefined,
  type: undefined,
  due: undefined,
} satisfies Partial<TaskSearch>

/** Сколько фильтров задано помимо быстрого вида (вкладки). */
export function activeFilterCount(s: TaskSearch): number {
  return (
    (s.discipline !== 'any' ? 1 : 0) +
    (s.location !== 'any' ? 1 : 0) +
    (s.tag ? 1 : 0) +
    (s.q ? 1 : 0) +
    (s.status ? 1 : 0) +
    (s.assignee ? 1 : 0) +
    (s.reporter ? 1 : 0) +
    (s.priority ? 1 : 0) +
    (s.type ? 1 : 0) +
    (s.due ? 1 : 0)
  )
}
