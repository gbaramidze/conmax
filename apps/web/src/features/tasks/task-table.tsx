import { tr } from '@/lib/tr'
import { Link } from '@tanstack/react-router'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight } from 'lucide-react'
import { Fragment, useState } from 'react'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { locationLabel, shortLocationLabel, type LocationRow } from '@/features/locations/api'
import { UserAvatar } from '@/features/profile/avatar'
import { SORT_DEFAULT_DIR, TASK_TYPE_LABELS, taskPlacePaths, type TaskRow, type TaskSort } from '@/features/tasks/api'
import { dueInfo, DUE_TONE_CLASS, formatDay, timeAgo } from '@/features/tasks/format'
import type { TaskGroupBucket } from '@/features/tasks/grouping'
import type { TaskSearch } from '@/features/tasks/list-search'
import { DisciplineBadge, PriorityLabel } from '@/features/tasks/status-badge'
import { StatusMenu } from '@/features/tasks/status-menu'
import { SubtaskChips } from '@/features/tasks/subtask-chips'
import { cn } from '@/lib/utils'

/** Колонки, которые можно включить в меню «Колонки». Основные (номер, название, статус, исполнитель, срок, приоритет) — всегда. */
export const OPTIONAL_COLUMNS = ['location', 'discipline', 'reporter', 'start', 'created', 'updated'] as const
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number]
export const OPTIONAL_COLUMN_LABELS: Record<OptionalColumn, string> = {
  location: tr('Место'),
  discipline: tr('Направление'),
  reporter: tr('Автор'),
  start: tr('Начало'),
  created: tr('Создана'),
  updated: tr('Изменена'),
}

const COLUMNS_KEY = 'tasks.columns'
export function readColumns(): OptionalColumn[] {
  try {
    const raw = JSON.parse(localStorage.getItem(COLUMNS_KEY) ?? '[]') as string[]
    return OPTIONAL_COLUMNS.filter((c) => raw.includes(c))
  } catch {
    return []
  }
}
export function saveColumns(cols: OptionalColumn[]) {
  localStorage.setItem(COLUMNS_KEY, JSON.stringify(cols))
}

/** Заголовок с сортировкой: первый щелчок — направление по умолчанию для колонки, повторный — обратное. */
function SortHead({
  sort,
  search,
  setSearch,
  children,
  className,
}: {
  sort: TaskSort
  search: TaskSearch
  setSearch: (patch: Partial<TaskSearch>) => void
  children: React.ReactNode
  className?: string
}) {
  const active = search.sort === sort
  const Icon = !active ? ArrowUpDown : search.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <TableHead className={className} aria-sort={active ? (search.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        className={cn('-ml-1.5 inline-flex items-center gap-1 rounded px-1.5 py-1 hover:bg-muted hover:text-foreground', active && 'text-foreground')}
        onClick={() => setSearch(active ? { dir: search.dir === 'asc' ? 'desc' : 'asc' } : { sort, dir: SORT_DEFAULT_DIR[sort] })}
      >
        {children}
        <Icon className={cn('size-3.5', !active && 'opacity-40')} aria-hidden />
      </button>
    </TableHead>
  )
}


export function TaskTable({
  buckets,
  grouped,
  tasks,
  code,
  projectId,
  search,
  setSearch,
  columns,
  locationRows,
  selected,
  setSelected,
}: {
  buckets: TaskGroupBucket[]
  grouped: boolean
  tasks: TaskRow[]
  code: string
  projectId: string
  search: TaskSearch
  setSearch: (patch: Partial<TaskSearch>) => void
  columns: OptionalColumn[]
  locationRows: LocationRow[]
  selected: Set<string>
  setSelected: (next: Set<string>) => void
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const show = (c: OptionalColumn) => columns.includes(c)
  const colCount = 7 + columns.length

  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected)
    if (on) next.add(id)
    else next.delete(id)
    setSelected(next)
  }

  return (
    <div className="overflow-hidden rounded-lg border bg-card shadow-soft">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/50 text-xs hover:bg-muted/50">
            <TableHead className="w-10 pr-0">
              <input
                type="checkbox"
                className="size-4 align-middle"
                aria-label={tr('Выбрать все задачи на экране')}
                checked={tasks.length > 0 && selected.size === tasks.length}
                ref={(el) => {
                  if (el) el.indeterminate = selected.size > 0 && selected.size < tasks.length
                }}
                onChange={(e) => setSelected(e.target.checked ? new Set(tasks.map((x) => x.id)) : new Set())}
              />
            </TableHead>
            <SortHead search={search} setSearch={setSearch} sort="key" className="w-28">{tr('Номер')}</SortHead>
            <SortHead search={search} setSearch={setSearch} sort="title">{tr('Название')}</SortHead>
            <SortHead search={search} setSearch={setSearch} sort="status" className="w-40">{tr('Статус')}</SortHead>
            <TableHead className="w-44">{tr('Исполнитель')}</TableHead>
            <SortHead search={search} setSearch={setSearch} sort="due" className="w-36">{tr('Срок')}</SortHead>
            <SortHead search={search} setSearch={setSearch} sort="priority" className="w-32">{tr('Приоритет')}</SortHead>
            {show('location') && <TableHead className="w-44">{tr('Место')}</TableHead>}
            {show('discipline') && <TableHead className="w-40">{tr('Направление')}</TableHead>}
            {show('reporter') && <TableHead className="w-40">{tr('Автор')}</TableHead>}
            {show('start') && <SortHead search={search} setSearch={setSearch} sort="start" className="w-28">{tr('Начало')}</SortHead>}
            {show('created') && <SortHead search={search} setSearch={setSearch} sort="created" className="w-28">{tr('Создана')}</SortHead>}
            {show('updated') && <SortHead search={search} setSearch={setSearch} sort="updated" className="w-32">{tr('Изменена')}</SortHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {buckets.map((b) => {
            const isCollapsed = collapsed.has(b.id)
            return (
              <Fragment key={b.id}>
                {grouped && (
                  <TableRow className="bg-muted/30 hover:bg-muted/40">
                    <TableCell colSpan={colCount} className="p-0">
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold"
                        onClick={() =>
                          setCollapsed((prev) => {
                            const next = new Set(prev)
                            if (next.has(b.id)) next.delete(b.id)
                            else next.add(b.id)
                            return next
                          })
                        }
                      >
                        {isCollapsed ? <ChevronRight className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
                        {b.label}
                        <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal tabular-nums text-muted-foreground">{b.tasks.length}</span>
                      </button>
                    </TableCell>
                  </TableRow>
                )}
                {!isCollapsed &&
                  b.tasks.map((t) => {
                    const due = dueInfo(t)
                    const done = t.status_category === 'done' || t.status_category === 'cancelled'
                    return (
                      <TableRow key={t.id} className="relative" data-state={selected.has(t.id) ? 'selected' : undefined}>
                        <TableCell className="relative z-10 w-10 pr-0 align-top">
                          <input
                            type="checkbox"
                            className="mt-1 size-4"
                            aria-label={tr('Выбрать задачу {{key}}', { key: t.key })}
                            checked={selected.has(t.id)}
                            onChange={(e) => toggle(t.id, e.target.checked)}
                          />
                        </TableCell>
                        <TableCell className="ident align-top text-muted-foreground">
                          <span className="mt-0.5 inline-block">{t.key}</span>
                        </TableCell>
                        <TableCell className="min-w-72 whitespace-normal align-top">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-start gap-2">
                              {t.type !== 'task' && (
                                <span className="mt-0.5 shrink-0 rounded border px-1.5 text-xs text-muted-foreground">{TASK_TYPE_LABELS[t.type]}</span>
                              )}
                              <Link
                                to="/projects/$code/tasks/$key"
                                params={{ code, key: t.key }}
                                search={search}
                                className={cn(
                                  'font-medium leading-snug after:absolute after:inset-0 hover:underline focus-visible:outline-offset-[-2px]',
                                  done && 'text-muted-foreground line-through decoration-muted-foreground/50',
                                )}
                              >
                                {t.title}
                              </Link>
                            </div>
                            <TaskMeta task={t} locationRows={locationRows} showLocation={!show('location')} showDiscipline={!show('discipline')} onTag={(tag) => setSearch({ tag })} />
                          </div>
                        </TableCell>
                        <TableCell className="align-top">
                          <StatusMenu task={t} projectId={projectId} />
                        </TableCell>
                        <TableCell className="align-top">
                          {t.assignee ? (
                            <span className="inline-flex max-w-44 items-center gap-2">
                              <UserAvatar name={t.assignee.full_name} className="size-6 text-[10px]" />
                              <span className="truncate">{t.assignee.full_name}</span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">{tr('Не назначен')}</span>
                          )}
                        </TableCell>
                        <TableCell className="align-top">
                          <div className="flex flex-col leading-tight">
                            <span className={due.tone === 'overdue' ? DUE_TONE_CLASS.overdue : due.tone === 'none' ? 'text-muted-foreground' : ''}>{due.date}</span>
                            {due.hint && <span className={cn('text-xs', DUE_TONE_CLASS[due.tone], due.tone === 'later' && 'text-muted-foreground')}>{due.hint}</span>}
                          </div>
                        </TableCell>
                        <TableCell className="align-top">
                          <PriorityLabel priority={t.priority} />
                        </TableCell>
                        {show('location') && (
                          <TableCell className="max-w-48 truncate align-top text-muted-foreground" title={placesTitle(t, locationRows)}>
                            {t.location_path ? placesShort(t, locationRows) : '—'}
                          </TableCell>
                        )}
                        {show('discipline') && (
                          <TableCell className="max-w-40 truncate align-top text-muted-foreground" title={t.discipline?.name}>
                            {t.discipline ? `${t.discipline.code} ${t.discipline.name}` : '—'}
                          </TableCell>
                        )}
                        {show('reporter') && <TableCell className="align-top text-muted-foreground">{t.reporter?.full_name ?? '—'}</TableCell>}
                        {show('start') && <TableCell className="align-top text-muted-foreground">{formatDay(t.planned_start)}</TableCell>}
                        {show('created') && <TableCell className="align-top text-muted-foreground">{formatDay(t.created_at)}</TableCell>}
                        {show('updated') && (
                          <TableCell className="align-top text-muted-foreground" title={new Date(t.updated_at).toLocaleString()}>
                            {timeAgo(t.updated_at)}
                          </TableCell>
                        )}
                      </TableRow>
                    )
                  })}
              </Fragment>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

/** Вторая строка под названием: направление, место, теги, подзадачи, чек-лист, файлы, комментарии. */
export function TaskMeta({
  task: t,
  locationRows,
  showLocation = true,
  showDiscipline = true,
  onTag,
}: {
  task: TaskRow
  locationRows: LocationRow[]
  showLocation?: boolean
  showDiscipline?: boolean
  onTag: (tag: string) => void
}) {
  const hasAny =
    (showDiscipline && t.discipline) ||
    (showLocation && t.location_path) ||
    t.tags.length > 0 ||
    t.parent ||
    t.subtask_stats.total > 0 ||
    t.badges.checklist_total + t.badges.attachments + t.badges.documents + t.badges.comments > 0
  if (!hasAny) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {showDiscipline && t.discipline && <DisciplineBadge code={t.discipline.code} name={t.discipline.name} color={t.discipline.color} />}
      {showLocation && t.location_path && (
        <span className="max-w-56 truncate rounded bg-muted px-1.5 py-0.5 text-muted-foreground" title={placesTitle(t, locationRows)}>
          {placesShort(t, locationRows)}
        </span>
      )}
      <SubtaskChips task={t} />
      {t.tags.map((tag) => (
        <button
          key={tag}
          type="button"
          className="relative z-10 rounded-full border px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => onTag(tag)}
          title={tr('Показать задачи с тегом {{tag}}', { tag })}
        >
          #{tag}
        </button>
      ))}
    </div>
  )
}

/** Место задачи кратко; если мест несколько — «+N». */
function placesShort(t: TaskRow, rows: Parameters<typeof locationLabel>[1]): string {
  const paths = taskPlacePaths(t)
  if (!paths.length) return ''
  return paths.length > 1 ? `${shortLocationLabel(paths[0]!, rows)} +${paths.length - 1}` : shortLocationLabel(paths[0]!, rows)
}

/** Все места задачи полностью — в подсказку. */
function placesTitle(t: TaskRow, rows: Parameters<typeof locationLabel>[1]): string | undefined {
  return taskPlacePaths(t).map((p) => locationLabel(p, rows)).join('\n') || undefined
}
