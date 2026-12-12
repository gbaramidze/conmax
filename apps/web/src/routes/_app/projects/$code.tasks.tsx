import { tr } from '@/lib/tr'
import { keepPreviousData, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link, Outlet } from '@tanstack/react-router'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarDays,
  ClipboardList,
  Columns3,
  Layers,
  List as ListIcon,
  Plus,
  SlidersHorizontal,
  UserX,
  Ban,
  Rows3,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useAuth } from '@/features/auth/auth-provider'
import { ExportButton } from '@/features/export/export-button'
import { isoToDate } from '@/features/export/xlsx'
import { disciplinesQuery, flattenDisciplines } from '@/features/disciplines/api'
import { flattenTree, locationLabel, locationsQuery, type LocationRow } from '@/features/locations/api'
import { UserAvatar } from '@/features/profile/avatar'
import { myPermissionsQuery, projectByCodeQuery, projectMembersQuery } from '@/features/projects/api'
import { TaskBoard } from '@/features/tasks/board'
import { BulkBar } from '@/features/tasks/bulk-bar'
import { TemplateDialog } from '@/features/tasks/template-dialog'
import { groupTasks } from '@/features/tasks/grouping'
import { NewTaskDialog } from '@/features/tasks/new-task-dialog'
import { ActiveFilterChips, TaskFilters, TaskSearchInput, type FilterSources } from '@/features/tasks/list-filters'
import { activeFilterCount, CLEARED_FILTERS, splitList, taskSearchSchema, toListParams, type TaskSearch } from '@/features/tasks/list-search'
import { dueInfo, DUE_TONE_CLASS } from '@/features/tasks/format'
import { PriorityIcon } from '@/features/tasks/status-badge'
import { StatusMenu } from '@/features/tasks/status-menu'
import { OPTIONAL_COLUMN_LABELS, OPTIONAL_COLUMNS, readColumns, saveColumns, TaskMeta, TaskTable, type OptionalColumn } from '@/features/tasks/task-table'
import {
  PRIORITY_LABELS,
  projectTagsQuery,
  reasonCodesQuery,
  SORT_DEFAULT_DIR,
  TASK_FILTER_LABELS,
  TASK_GROUP_LABELS,
  TASK_GROUPS,
  TASK_LIST_LIMIT,
  TASK_SORT_LABELS,
  TASK_SORTS,
  TASK_TYPE_LABELS,
  TASK_VIEW_TABS,
  taskSummaryQuery,
  tasksQuery,
  workflowQuery,
  type TaskFilter,
  type TaskRow,
  type TaskSort,
  type TaskSummary,
  taskPlacePaths,
} from '@/features/tasks/api'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { PageSkeleton } from '@/components/page-skeleton'

export const Route = createFileRoute('/_app/projects/$code/tasks')({
  validateSearch: taskSearchSchema,
  // Список задач грузит сам компонент: при смене фильтров страница не перерисовывается целиком,
  // а старые строки видны, пока не придут новые (иначе закрывались бы открытые меню фильтров)
  loader: async ({ context: { queryClient }, params }) => {
    const project = await queryClient.ensureQueryData(projectByCodeQuery(params.code))
    if (!project) return
    await Promise.all([
      queryClient.ensureQueryData(disciplinesQuery(project.id)),
      queryClient.ensureQueryData(myPermissionsQuery(project.id)),
      queryClient.ensureQueryData(workflowQuery),
      queryClient.ensureQueryData(reasonCodesQuery),
      queryClient.ensureQueryData(locationsQuery(project.id)),
    ])
  },
  pendingComponent: () => <PageSkeleton variant="list" label={tr('Загружаем задачи…')} />,
  component: TasksPage,
})

/** Сколько задач в каждой вкладке (из сводки по проекту); у «Я автор», «Закрытые» и «Все» числа нет. */
function tabCount(f: TaskFilter, s: TaskSummary | undefined): number | null {
  if (!s) return null
  return f === 'open' ? s.open : f === 'mine' ? s.mine : f === 'overdue' ? s.overdue : f === 'blocked' ? s.blocked : f === 'unassigned' ? s.unassigned : null
}

function TasksPage() {
  const { code } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { session } = useAuth()
  const queryClient = useQueryClient()
  const userId = session!.user.id

  const { data: project } = useSuspenseQuery(projectByCodeQuery(code))
  const p = project!
  const { data: permissions } = useSuspenseQuery(myPermissionsQuery(p.id))
  const { data: disciplineRows } = useSuspenseQuery(disciplinesQuery(p.id))
  const { data: workflow } = useSuspenseQuery(workflowQuery)
  const listParams = toListParams(search, disciplineRows)
  const tasksResult = useQuery({ ...tasksQuery(p.id, listParams, userId), placeholderData: keepPreviousData })
  const tasks = useMemo(() => tasksResult.data ?? [], [tasksResult.data])
  const loading = tasksResult.isPending
  const refreshing = tasksResult.isPlaceholderData
  const { data: locationRows } = useSuspenseQuery(locationsQuery(p.id))
  const { data: summary } = useQuery(taskSummaryQuery(p.id, userId))
  const { data: members } = useQuery(projectMembersQuery(p.id))
  const { data: tags } = useQuery(projectTagsQuery(p.id))

  const sources: FilterSources = useMemo(() => {
    const workflowId = tasks[0]?.workflow_id ?? workflow.statuses[0]?.workflow_id
    const people = new Map<string, string>()
    for (const m of members ?? []) if (m.user) people.set(m.user.id, m.user.full_name)
    // исполнители и авторы, которых уже нет в команде, тоже должны находиться
    for (const t of tasks) {
      if (t.assignee) people.set(t.assignee.id, t.assignee.full_name)
      if (t.reporter) people.set(t.reporter.id, t.reporter.full_name)
    }
    return {
      statuses: workflow.statuses.filter((s) => s.workflow_id === workflowId),
      people: [...people.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      disciplines: flattenDisciplines(disciplineRows),
      locations: flattenTree(locationRows),
      tags: tags ?? [],
      uid: userId,
    }
  }, [workflow, tasks, members, disciplineRows, locationRows, tags, userId])

  const buckets = useMemo(
    () => groupTasks(tasks, search.group, (path) => locationLabel(path, locationRows)),
    [tasks, search.group, locationRows],
  )
  // поиск по мере набора не засоряет историю браузера; остальные изменения — новый шаг «Назад»
  const setSearch = (patch: Partial<TaskSearch>) => void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: Object.keys(patch).length === 1 && 'q' in patch })

  const [columns, setColumns] = useState<OptionalColumn[]>(readColumns)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [templateOpen, setTemplateOpen] = useState(false)
  useEffect(() => {
    if (!search.create) return
    if (search.create === 'template') setTemplateOpen(true)
    // с задержкой: закрывающееся меню «Создать» возвращает фокус на свою кнопку и перехватило бы его
    else setTimeout(() => setCreateOpen(true), 250)
    void navigate({ search: (prev) => ({ ...prev, create: undefined }), replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.create])
  // выбор для массовых действий; при смене списка (фильтры, обновление) остаются только ещё показанные задачи
  const [selectedRaw, setSelected] = useState<Set<string>>(new Set())
  const selected = useMemo(() => new Set([...selectedRaw].filter((id) => tasks.some((t) => t.id === id))), [selectedRaw, tasks])

  // Realtime: чужие изменения задач обновляют список
  useEffect(() => {
    const channel = supabase
      .channel(`tasks:${p.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks', filter: `project_id=eq.${p.id}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ['tasks', p.id] })
        void queryClient.invalidateQueries({ queryKey: ['task'] })
      })
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [p.id, queryClient])

  const canCreate = permissions.includes('task.create')
  const canAssign = permissions.includes('task.assign')
  const disc = splitList(search.discipline).filter((d) => d !== 'none')
  const defaultDiscipline = disc.length === 1 ? disc[0] : undefined
  const filterCount = activeFilterCount(search)
  const truncated = tasks.length >= TASK_LIST_LIMIT
  const tabs: TaskFilter[] = TASK_VIEW_TABS.includes(search.filter as (typeof TASK_VIEW_TABS)[number])
    ? [...TASK_VIEW_TABS]
    : [...TASK_VIEW_TABS, search.filter] // пришли по ссылке «Заблокированные» / «Без исполнителя» — показываем и эту вкладку

  return (
    <div className="flex flex-col gap-3">
      {/* Строка 1: быстрые виды и действия */}
      <div className="flex items-center gap-3">
        <nav
          aria-label={tr('Быстрые виды задач')}
          className="-mx-4 flex min-w-0 flex-1 gap-1 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden"
        >
          {tabs.map((f) => {
            const n = tabCount(f, summary)
            const active = search.filter === f
            return (
              <Link
                key={f}
                to="/projects/$code/tasks"
                params={{ code }}
                search={{ ...search, filter: f }}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm transition-colors md:min-h-8',
                  active ? 'bg-foreground font-medium text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {TASK_FILTER_LABELS[f]}
                {n !== null && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 text-xs tabular-nums',
                      active ? 'bg-background/20' : f === 'overdue' && n > 0 ? 'bg-destructive/10 font-medium text-destructive' : 'bg-muted',
                    )}
                  >
                    {n}
                  </span>
                )}
              </Link>
            )
          })}
        </nav>

        <div className="hidden shrink-0 items-center gap-2 md:flex">
          {canCreate && (
            <Button variant="outline" size="sm" onClick={() => setTemplateOpen(true)} title={tr('Создать набор типовых задач на несколько мест')}>
              <ClipboardList />
              {tr('Из шаблона')}
            </Button>
          )}
          <ExportButton
            fileName={tr('Задачи {{code}}', { code: p.code })}
            disabled={tasks.length === 0}
            build={() => ({
              name: tr('Задачи'),
              headers: [tr('Ключ'), tr('Название'), tr('Тип'), tr('Статус'), tr('Приоритет'), tr('Исполнитель'), tr('Автор'), tr('Организация'), tr('Направление'), tr('Место'), tr('Начало'), tr('Срок'), tr('Теги'), tr('Подзадачи'), tr('Чек-лист'), tr('Вложений'), tr('Создана'), tr('Изменена')],
              rows: tasks.map((t) => [
                t.key,
                t.title,
                TASK_TYPE_LABELS[t.type],
                t.status?.name ?? '',
                PRIORITY_LABELS[t.priority],
                t.assignee?.full_name ?? '',
                t.reporter?.full_name ?? '',
                t.organization?.name ?? '',
                t.discipline ? `${t.discipline.code} ${t.discipline.name}` : '',
                taskPlacePaths(t).map((p) => locationLabel(p, locationRows)).join('; '),
                isoToDate(t.planned_start),
                isoToDate(t.due_date),
                t.tags.join(', '),
                t.subtask_stats.total ? `${t.subtask_stats.done}/${t.subtask_stats.total}` : '',
                t.badges.checklist_total ? `${t.badges.checklist_done}/${t.badges.checklist_total}` : '',
                t.badges.attachments,
                isoToDate(t.created_at),
                isoToDate(t.updated_at),
              ]),
            })}
          />
          {canCreate && (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus />
              {tr('Новая задача')}
            </Button>
          )}
        </div>
      </div>

      {/* Что требует внимания — словами и с переходом к этим задачам */}
      <AttentionLine summary={summary} search={search} code={code} />

      {/* Строка 2: поиск и фильтры (десктоп) */}
      <div className="hidden md:block">
        <TaskFilters layout="bar" search={search} setSearch={setSearch} sources={sources} />
      </div>

      {/* Телефон: поиск, кнопка фильтров, вид */}
      <div className="flex items-center gap-2 md:hidden">
        <TaskSearchInput value={search.q} onChange={(q) => setSearch({ q })} className="min-w-0 flex-1" />
        <Button variant="outline" size="icon" className="relative shrink-0" aria-label={tr('Фильтры и сортировка')} onClick={() => setFiltersOpen(true)}>
          <SlidersHorizontal />
          {filterCount > 0 && (
            <span className="absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-full bg-signal text-xs font-semibold text-signal-foreground">
              {filterCount}
            </span>
          )}
        </Button>
        <ViewSwitch search={search} setSearch={setSearch} code={code} />
      </div>

      {/* Строка 3: что сейчас отфильтровано и сколько найдено */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 md:flex-nowrap md:items-start">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
        <p className="py-1 text-sm text-muted-foreground" aria-live="polite">
          {loading ? ' ' : truncated
            ? tr('Показаны первые {{n}} задач — уточните фильтры', { n: TASK_LIST_LIMIT })
            : tr('Найдено задач: {{n}}', { n: tasks.length })}
          {search.view === 'list' && search.group === 'none' && (
            <span className="hidden md:inline"> · {TASK_SORT_LABELS[search.sort].toLowerCase()}</span>
          )}
        </p>
        <ActiveFilterChips search={search} setSearch={setSearch} sources={sources} />
        </div>
        <div className="hidden md:block">
          <ViewControls search={search} setSearch={setSearch} code={code} columns={columns} setColumns={(c) => (setColumns(c), saveColumns(c))} />
        </div>
      </div>

      {loading ? (
        <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground shadow-soft">{tr('Загружаем задачи…')}</p>
      ) : tasksResult.isError ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border bg-card p-6 shadow-soft">
          <p className="text-sm">{tr('Не удалось загрузить задачи. Проверьте соединение.')}</p>
          <Button variant="outline" onClick={() => void tasksResult.refetch()}>{tr('Повторить')}</Button>
        </div>
      ) : search.view === 'board' ? (
        <TaskBoard tasks={tasks} projectId={p.id} code={code} search={search} queryKey={tasksQuery(p.id, listParams, userId).queryKey} />
      ) : tasks.length === 0 ? (
        <EmptyState
          filtered={filterCount > 0 || search.filter !== 'open'}
          canCreate={canCreate}
          onReset={() => setSearch({ ...CLEARED_FILTERS, filter: 'open' })}
          onCreate={() => setCreateOpen(true)}
        />
      ) : (
        <>
          {/* Телефон: карточки */}
          <div className="flex flex-col gap-4 md:hidden">
            {buckets.map((b) => (
              <section key={b.id} className="flex flex-col gap-2">
                {search.group !== 'none' && (
                  <h2 className="px-1 text-sm font-semibold">
                    {b.label} <span className="font-normal text-muted-foreground">{b.tasks.length}</span>
                  </h2>
                )}
                <ul className="flex flex-col gap-2">
                  {b.tasks.map((t) => (
                    <li key={t.id}>
                      <TaskCardRow task={t} code={code} projectId={p.id} search={search} locationRows={locationRows} onTag={(tag) => setSearch({ tag })} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>

          <div className={cn('hidden transition-opacity md:block', refreshing && 'opacity-60')} aria-busy={refreshing}>
            <TaskTable
              buckets={buckets}
              grouped={search.group !== 'none'}
              tasks={tasks}
              code={code}
              projectId={p.id}
              search={search}
              setSearch={setSearch}
              columns={columns}
              locationRows={locationRows}
              selected={selected}
              setSelected={setSelected}
            />
          </div>

          {selected.size > 0 && (
            <div className="hidden md:block">
              <BulkBar
                projectId={p.id}
                selected={tasks.filter((x) => selected.has(x.id))}
                canAssign={canAssign}
                disciplineRows={disciplineRows}
                onClear={() => setSelected(new Set())}
              />
            </div>
          )}
        </>
      )}

      {templateOpen && <TemplateDialog projectId={p.id} onClose={() => setTemplateOpen(false)} />}

      {/* Телефон: создание — круглая кнопка внизу справа */}
      {canCreate && (
        <Button
          size="icon-lg"
          className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-4 z-20 size-14 rounded-full shadow-lg md:hidden"
          aria-label={tr('Создать задачу')}
          onClick={() => setCreateOpen(true)}
        >
          <Plus className="size-6" />
        </Button>
      )}

      {createOpen && <NewTaskDialog projectId={p.id} canAssign={canAssign} defaultDiscipline={defaultDiscipline} onClose={() => setCreateOpen(false)} />}

      <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
        <SheetContent side="bottom" className="max-h-[90svh] overflow-y-auto rounded-t-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] md:hidden">
          <SheetHeader className="p-0">
            <SheetTitle>{tr('Фильтры и сортировка')}</SheetTitle>
            <SheetDescription>{tr('Выберите, какие задачи показать и в каком порядке.')}</SheetDescription>
          </SheetHeader>
          <TaskFilters layout="sheet" search={search} setSearch={setSearch} sources={sources} />
          <div className="flex flex-col gap-2 border-t pt-4">
            <SortMenu search={search} setSearch={setSearch} wide />
            <GroupMenu search={search} setSearch={setSearch} wide />
          </div>
          <div className="flex gap-2">
            {filterCount > 0 && (
              <Button size="lg" variant="outline" onClick={() => setSearch(CLEARED_FILTERS)}>
                {tr('Сбросить')}
              </Button>
            )}
            <Button size="lg" className="flex-1" onClick={() => setFiltersOpen(false)}>
              {tr('Показать задач: {{n}}', { n: tasks.length })}
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      <Outlet />
    </div>
  )
}

/** «Требуют внимания: 3 просрочены · 2 заблокированы · 5 без исполнителя» — только если есть что показать. */
function AttentionLine({ summary, search, code }: { summary: TaskSummary | undefined; search: TaskSearch; code: string }) {
  if (!summary) return null
  const items = [
    { f: 'overdue' as const, n: summary.overdue, Icon: AlertTriangle, text: tr('просрочены: {{n}}', { n: summary.overdue }), cls: 'text-destructive' },
    { f: 'blocked' as const, n: summary.blocked, Icon: Ban, text: tr('заблокированы: {{n}}', { n: summary.blocked }), cls: 'text-red-700 dark:text-red-300' },
    { f: 'unassigned' as const, n: summary.unassigned, Icon: UserX, text: tr('без исполнителя: {{n}}', { n: summary.unassigned }), cls: 'text-amber-700 dark:text-amber-400' },
  ].filter((x) => x.n > 0)
  if (items.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
      <span className="mr-1 font-medium">{tr('Требуют внимания:')}</span>
      {items.map((x, i) => (
        <span key={x.f} className="inline-flex items-center gap-1">
          {i > 0 && <span className="text-muted-foreground" aria-hidden>·</span>}
          <Link
            to="/projects/$code/tasks"
            params={{ code }}
            search={{ ...search, ...CLEARED_FILTERS, filter: x.f }}
            className={cn('inline-flex items-center gap-1 rounded px-1 underline-offset-4 hover:underline', x.cls, search.filter === x.f && 'font-semibold underline')}
          >
            <x.Icon className="size-3.5" aria-hidden />
            {x.text}
          </Link>
        </span>
      ))}
    </div>
  )
}

function EmptyState({ filtered, canCreate, onReset, onCreate }: { filtered: boolean; canCreate: boolean; onReset: () => void; onCreate: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border bg-card p-6 shadow-soft">
      <p className="font-medium">{filtered ? tr('По этим условиям задач нет') : tr('Открытых задач пока нет')}</p>
      <p className="text-sm text-muted-foreground">
        {filtered
          ? tr('Попробуйте убрать часть фильтров или переключиться на вкладку «Все».')
          : tr('Создайте первую задачу: назначьте исполнителя и срок — он получит уведомление.')}
      </p>
      <div className="flex gap-2">
        {filtered && (
          <Button variant="outline" onClick={onReset}>
            {tr('Сбросить фильтры')}
          </Button>
        )}
        {canCreate && (
          <Button onClick={onCreate}>
            <Plus />
            {tr('Новая задача')}
          </Button>
        )}
      </div>
    </div>
  )
}

/** Список / Доска / Календарь. */
function ViewSwitch({ search, setSearch, code }: { search: TaskSearch; setSearch: (patch: Partial<TaskSearch>) => void; code: string }) {
  return (
    <div role="group" aria-label={tr('Вид')} className="flex shrink-0 overflow-hidden rounded-lg border bg-card">
      <Button
        variant={search.view === 'list' ? 'secondary' : 'ghost'}
        size="icon-sm"
        className="rounded-none"
        aria-pressed={search.view === 'list'}
        aria-label={tr('Список')}
        title={tr('Список')}
        onClick={() => setSearch({ view: 'list' })}
      >
        <ListIcon />
      </Button>
      <Button
        variant={search.view === 'board' ? 'secondary' : 'ghost'}
        size="icon-sm"
        className="rounded-none border-l"
        aria-pressed={search.view === 'board'}
        aria-label={tr('Доска')}
        title={tr('Доска по статусам')}
        onClick={() => setSearch({ view: 'board' })}
      >
        <Columns3 />
      </Button>
      <Button asChild variant="ghost" size="icon-sm" className="rounded-none border-l" aria-label={tr('Календарь')} title={tr('Календарь проекта: сроки задач, совещания, график')}>
        <Link to="/projects/$code/calendar" params={{ code }} search={{ types: 'task_due,task_need' }}>
          <CalendarDays />
        </Link>
      </Button>
    </div>
  )
}

function SortMenu({ search, setSearch, wide }: { search: TaskSearch; setSearch: (patch: Partial<TaskSearch>) => void; wide?: boolean }) {
  const DirIcon = search.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={cn(wide && 'h-11 w-full justify-between md:h-11')} title={tr('Сортировка')}>
          {wide ? <span>{tr('Сортировка')}</span> : <DirIcon />}
          <span className={cn(wide ? 'ml-auto font-semibold' : 'max-lg:sr-only')}>{TASK_SORT_LABELS[search.sort]}</span>
          {wide && <DirIcon />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{tr('Сортировать')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={search.sort} onValueChange={(v) => setSearch({ sort: v as TaskSort, dir: SORT_DEFAULT_DIR[v as TaskSort] })}>
          {TASK_SORTS.map((s) => (
            <DropdownMenuRadioItem key={s} value={s}>
              {TASK_SORT_LABELS[s]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={search.dir} onValueChange={(v) => setSearch({ dir: v as 'asc' | 'desc' })}>
          <DropdownMenuRadioItem value="asc">
            <ArrowUp className="size-4 text-muted-foreground" aria-hidden /> {tr('По возрастанию')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="desc">
            <ArrowDown className="size-4 text-muted-foreground" aria-hidden /> {tr('По убыванию')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function GroupMenu({ search, setSearch, wide }: { search: TaskSearch; setSearch: (patch: Partial<TaskSearch>) => void; wide?: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(wide && 'h-11 w-full justify-between md:h-11', !wide && search.group !== 'none' && 'border-primary/40 bg-primary/5')}
          title={tr('Группировка')}
        >
          {wide ? <span>{tr('Группировка')}</span> : <Layers />}
          <span className={cn(wide ? 'ml-auto font-semibold' : 'max-lg:sr-only')}>
            {search.group === 'none' ? (wide ? tr('Нет') : tr('Группы')) : TASK_GROUP_LABELS[search.group]}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{tr('Группировать')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={search.group} onValueChange={(v) => setSearch({ group: v as TaskSearch['group'] })}>
          {TASK_GROUPS.map((g) => (
            <DropdownMenuRadioItem key={g} value={g}>
              {TASK_GROUP_LABELS[g]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Группировка, сортировка, колонки и вид — правая часть панели над списком. */
function ViewControls({
  search,
  setSearch,
  code,
  columns,
  setColumns,
}: {
  search: TaskSearch
  setSearch: (patch: Partial<TaskSearch>) => void
  code: string
  columns: OptionalColumn[]
  setColumns: (c: OptionalColumn[]) => void
}) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      {search.view === 'list' && <GroupMenu search={search} setSearch={setSearch} />}
      {search.view === 'list' && <SortMenu search={search} setSearch={setSearch} />}
      {search.view === 'list' && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" aria-label={tr('Колонки таблицы')} title={tr('Колонки таблицы')}>
              <Rows3 className="rotate-90" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{tr('Дополнительные колонки')}</DropdownMenuLabel>
            {OPTIONAL_COLUMNS.map((c) => (
              <DropdownMenuCheckboxItem
                key={c}
                checked={columns.includes(c)}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) => setColumns(on ? OPTIONAL_COLUMNS.filter((x) => x === c || columns.includes(x)) : columns.filter((x) => x !== c))}
              >
                {OPTIONAL_COLUMN_LABELS[c]}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <ViewSwitch search={search} setSearch={setSearch} code={code} />
    </div>
  )
}

/** Карточка задачи в списке на телефоне: вся карточка нажимается, статус меняется из меню. */
function TaskCardRow({
  task: t,
  code,
  projectId,
  search,
  locationRows,
  onTag,
}: {
  task: TaskRow
  code: string
  projectId: string
  search: TaskSearch
  locationRows: LocationRow[]
  onTag: (tag: string) => void
}) {
  const due = dueInfo(t)
  return (
    <div className="relative flex flex-col gap-2 rounded-lg border bg-card p-3.5 shadow-soft active:bg-muted">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <PriorityIcon priority={t.priority} />
          <span className="ident text-muted-foreground">{t.key}</span>
          {t.type !== 'task' && <span className="rounded border px-1.5 text-xs text-muted-foreground">{TASK_TYPE_LABELS[t.type]}</span>}
        </span>
        <StatusMenu task={t} projectId={projectId} />
      </div>
      <Link to="/projects/$code/tasks/$key" params={{ code, key: t.key }} search={search} className="line-clamp-3 font-medium after:absolute after:inset-0 after:rounded-lg">
        {t.title}
      </Link>
      <TaskMeta task={t} locationRows={locationRows} onTag={onTag} />
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
          {t.assignee && <UserAvatar name={t.assignee.full_name} className="size-5 text-[9px]" />}
          <span className="truncate">{t.assignee?.full_name ?? tr('Не назначен')}</span>
        </span>
        {t.due_date && (
          <span className={cn('shrink-0', DUE_TONE_CLASS[due.tone])}>
            {due.date}
            {due.hint && due.tone !== 'later' && ` · ${due.hint}`}
          </span>
        )}
      </div>
    </div>
  )
}

