import { tr } from '@/lib/tr'
import { currentLocale } from '@/lib/i18n'
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { ChevronDown, Copy, CornerDownRight, Hash, Link2, Maximize2, MoreHorizontal, Trash2, X } from 'lucide-react'
import { Suspense, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { DatePicker } from '@/components/ui/date-picker'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ActivityFeed } from '@/features/activity/activity-feed'
import { useAuth } from '@/features/auth/auth-provider'
import { locationLabel, locationsQuery, shortLocationLabel } from '@/features/locations/api'
import { LocationTreeSelect } from '@/features/locations/location-tree-select'
import { WatchButton } from '@/features/notifications/watch-button'
import { UserAvatar } from '@/features/profile/avatar'
import { myPermissionsQuery, projectMembersQuery } from '@/features/projects/api'
import { disciplinesQuery, flattenDisciplines } from '@/features/disciplines/api'
import {
  DEFAULT_TASK_SEARCH,
  deleteTask,
  PRIORITY_LABELS,
  projectTagsQuery,
  reasonCodesQuery,
  setTaskLocations,
  TASK_TYPE_LABELS,
  taskPlaceIds,
  updateTask,
  type Priority,
  type TaskPatch,
  type TaskRow,
} from '@/features/tasks/api'
import { EntityDocuments } from '@/features/documents/entity-documents'
import { TaskPlanLinks } from '@/features/plans/task-plan-links'
import { AttachmentsSection } from '@/features/tasks/attachments-section'
import { ChecklistsSection } from '@/features/tasks/checklists'
import { DescriptionEditor } from '@/features/tasks/description-editor'
import { FacetPicker, type FacetOption } from '@/features/tasks/facet-picker'
import { dueInfo, DUE_TONE_CLASS, formatDay, timeAgo } from '@/features/tasks/format'
import { PriorityIcon, PriorityLabel } from '@/features/tasks/status-badge'
import { StatusMenu } from '@/features/tasks/status-menu'
import { SubtasksSection } from '@/features/tasks/subtasks-section'
import { copyText } from '@/lib/utils'
import { cn } from '@/lib/utils'

/** «Бетон, приёмка #2» → ['бетон', 'приёмка-2']: нижний регистр, без решёток и пробелов, до 10 штук. */
function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-')
}

const createdFmt = new Intl.DateTimeFormat(currentLocale(), { dateStyle: 'medium' })

/** Поле свойства в духе «нажми на значение — измени его»: без рамки, рамка появляется при наведении. */
const fieldBtn =
  'flex min-h-9 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-sm outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:bg-transparent'

/**
 * Карточка задачи. В боковой панели и на отдельной странице устройство одно:
 * сверху номер, действия, название и статус; слева суть (описание, чек-листы, подзадачи, файлы, обсуждение),
 * справа свойства. На узком экране свойства идут сразу после статуса.
 */
export function TaskPanel({ task, projectId, layout = 'sheet' }: { task: TaskRow; projectId: string; layout?: 'sheet' | 'page' }) {
  const { code } = useParams({ strict: false }) as { code: string }
  const { session } = useAuth()
  const uid = session!.user.id
  const queryClient = useQueryClient()
  const { data: permissions } = useSuspenseQuery(myPermissionsQuery(projectId))
  const { data: members } = useQuery(projectMembersQuery(projectId))
  const { data: disciplineRows } = useQuery(disciplinesQuery(projectId))
  const { data: locationRows } = useQuery(locationsQuery(projectId))
  const { data: projectTags } = useQuery(projectTagsQuery(projectId))

  const isOwn = task.assignee_id === uid || task.reporter_id === uid
  const canEdit = permissions.includes('task.edit.any') || (permissions.includes('task.edit.own') && isOwn)
  const canAssign = canEdit && permissions.includes('task.assign')
  // Ответственный от подрядчика назначает только сотрудников своей организации (сервер проверяет это тоже)
  const me = members?.find((m) => m.user?.id === uid)
  const onlyOrgId = me?.role?.code === 'subcontractor_lead' ? (me.organization?.id ?? null) : null

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['tasks', projectId] })
    await queryClient.invalidateQueries({ queryKey: ['task', task.key] })
    await queryClient.invalidateQueries({ queryKey: ['activity'] })
  }

  const patch = useMutation({
    mutationFn: (p: TaskPatch) => updateTask(task.id, p),
    onSuccess: refresh,
    onError: (e) =>
      toast.error(
        e.message === 'forbidden' || (e as { code?: string }).code === '42501'
          ? tr('У вас нет права на это изменение.')
          : tr('Не удалось сохранить. Попробуйте ещё раз.'),
      ),
  })

  // места задачи целиком (их может быть несколько; первое — главное)
  const placeIds = taskPlaceIds(task)
  const savePlaces = useMutation({
    mutationFn: (ids: string[]) => setTaskLocations(task.id, ids),
    onSuccess: refresh,
    onError: (e) =>
      toast.error(
        (e as { code?: string }).code === '42501'
          ? tr('У вас нет права на это изменение.')
          : (e as { message?: string }).message?.includes('location_required')
            ? tr('У замечания должно быть место.')
            : tr('Не удалось сохранить. Попробуйте ещё раз.'),
      ),
  })
  const placePaths = placeIds
    .map((id) => (locationRows ?? []).find((l) => l.id === id)?.path ?? (id === task.location_id ? task.location_path : null))
    .filter((x): x is string => !!x)

  const navigate = useNavigate()
  const canDelete = permissions.includes('task.delete')
  const remove = useMutation({
    mutationFn: () => deleteTask(task.id),
    onSuccess: async (n) => {
      toast.success(n > 1 ? tr('{{key}}: задача и подзадачи удалены ({{n}})', { key: task.key, n }) : tr('{{key}}: задача удалена', { key: task.key }))
      await navigate({ to: '/projects/$code/tasks', params: { code }, search: DEFAULT_TASK_SEARCH })
      queryClient.removeQueries({ queryKey: ['task', task.key] })
      await queryClient.invalidateQueries({ queryKey: ['tasks', projectId] })
    },
    onError: (e) =>
      toast.error((e as { code?: string }).code === '42501' ? tr('У вас нет права удалять задачи.') : tr('Не удалось удалить задачу. Попробуйте ещё раз.')),
  })
  const confirmDelete = () => {
    const text = task.subtask_stats.total
      ? tr('Удалить задачу {{key}} вместе с подзадачами ({{n}}), комментариями и файлами? Восстановить будет нельзя.', { key: task.key, n: task.subtask_stats.total })
      : tr('Удалить задачу {{key}} вместе с комментариями и файлами? Восстановить будет нельзя.', { key: task.key })
    if (window.confirm(text)) remove.mutate()
  }

  const pageUrl = `${window.location.origin}/projects/${code}/task/${task.key}`
  const copy = async (text: string, ok: string) => ((await copyText(text)) ? toast.success(ok) : toast.error(tr('Не удалось скопировать.')))

  // Варианты для выбора
  const people: FacetOption[] = useMemo(() => {
    const list = (members ?? [])
      .filter((m) => m.user && (!onlyOrgId || m.organization?.id === onlyOrgId))
      .map((m) => ({
        value: m.user!.id,
        label: m.user!.full_name,
        keywords: `${m.organization?.name ?? ''} ${m.role?.name ?? ''}`,
        prefix: <UserAvatar name={m.user!.full_name} path={m.user!.avatar_path} className="size-5 text-[9px]" />,
      }))
    return [{ value: 'none', label: tr('Без исполнителя'), special: true }, ...list]
  }, [members, onlyOrgId])
  const disciplineOptions: FacetOption[] = useMemo(
    () => [
      { value: 'none', label: tr('Без направления'), special: true },
      ...flattenDisciplines(disciplineRows ?? []).map((d) => ({
        value: d.id,
        label: d.name,
        depth: d.depth,
        keywords: d.code,
        prefix: <span className="ident text-muted-foreground">{d.code}</span>,
      })),
    ],
    [disciplineRows],
  )

  const due = dueInfo(task)
  const subtitle = (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
      <button
        type="button"
        className="ident rounded px-1 -mx-1 hover:bg-muted hover:text-foreground"
        title={tr('Скопировать номер')}
        onClick={() => void copy(task.key, tr('Номер {{key}} скопирован', { key: task.key }))}
      >
        {task.key}
      </button>
      <span aria-hidden>·</span>
      <span>{TASK_TYPE_LABELS[task.type]}</span>
      {task.parent && (
        <Link
          to="/projects/$code/tasks/$key"
          params={{ code, key: task.parent.key }}
          search={DEFAULT_TASK_SEARCH}
          className="inline-flex min-w-0 items-center gap-1 rounded border px-1.5 py-0.5 text-xs hover:bg-muted hover:text-foreground"
          title={task.parent.title}
        >
          <CornerDownRight className="size-3 shrink-0" aria-hidden />
          {tr('подзадача')} <span className="ident">{task.parent.key}</span>
          <span className="max-w-48 truncate">{task.parent.title}</span>
        </Link>
      )}
    </div>
  )

  return (
    <div className="@container flex flex-col gap-4">
      {/* Шапка: номер и тип, действия справа (крестик панели — в углу, поэтому отступ справа) */}
      <div className={cn('flex items-start gap-2', layout === 'sheet' && 'pr-10')}>
        <div className="min-w-0 flex-1 pt-1">{subtitle}</div>
        <div className="flex shrink-0 items-center gap-1">
          <WatchButton entity={{ type: 'task', id: task.id }} compact />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={tr('Ещё действия')} title={tr('Ещё действия')}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuItem onSelect={() => void copy(pageUrl, tr('Ссылка скопирована'))}>
                <Link2 /> {tr('Скопировать ссылку')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void copy(`${task.key} ${task.title}`, tr('Скопировано'))}>
                <Copy /> {tr('Скопировать номер и название')}
              </DropdownMenuItem>
              {layout === 'sheet' && (
                <DropdownMenuItem asChild>
                  <Link to="/projects/$code/task/$key" params={{ code, key: task.key }}>
                    <Maximize2 /> {tr('Открыть на отдельной странице')}
                  </Link>
                </DropdownMenuItem>
              )}
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" disabled={remove.isPending} onSelect={confirmDelete}>
                    <Trash2 /> {tr('Удалить задачу')}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <TitleEditor title={task.title} canEdit={canEdit} onSave={(title) => patch.mutate({ title })} />

      {/* Статус и следующий шаг; срок словами рядом */}
      <div className="flex flex-wrap items-center gap-2">
        <StatusMenu task={task} projectId={projectId} variant="button" quick={2} />
        {task.due_date && (
          <span className={cn('ml-auto inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm', due.tone === 'overdue' && 'border-destructive/40 bg-destructive/5')}>
            <span className="text-muted-foreground">{tr('Срок')}</span>
            <span className={DUE_TONE_CLASS[due.tone]}>{due.date}</span>
            {due.hint && <span className={cn('text-xs', DUE_TONE_CLASS[due.tone], due.tone === 'later' && 'text-muted-foreground')}>· {due.hint}</span>}
          </span>
        )}
      </div>

      {task.status_category === 'blocked' && task.blocked_reason_code && <BlockedNote code={task.blocked_reason_code} comment={task.blocked_comment} />}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 @2xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-7">
          <section className="flex flex-col gap-2" aria-label={tr('Описание')}>
            <h3 className="text-sm font-semibold">{tr('Описание')}</h3>
            <DescriptionEditor
              doc={task.description}
              canEdit={canEdit}
              saving={patch.isPending}
              onSave={async (doc) => {
                await patch.mutateAsync({ description: doc }).catch(() => undefined)
              }}
            />
          </section>

          <ChecklistsSection taskId={task.id} canEdit={canEdit} />

          <SubtasksSection task={task} projectId={projectId} canCreate={permissions.includes('task.create')} />

          <AttachmentsSection
            entity={{ type: 'task', id: task.id }}
            projectId={projectId}
            canAdd={permissions.includes('comment.create')}
            canManage={canEdit}
            compact
          />

          <EntityDocuments entity={{ type: 'task', id: task.id }} projectId={projectId} code={code} title={tr('Документы по задаче')} compact />

          <TaskPlanLinks taskId={task.id} taskKey={task.key} code={code} />

          <div className="border-t pt-5">
            <Suspense fallback={<p className="text-sm text-muted-foreground">{tr('Загружаем обсуждение…')}</p>}>
              <ActivityFeed entity={{ type: 'task', id: task.id }} projectId={projectId} />
            </Suspense>
          </div>
        </div>

        <aside className="order-first @2xl:order-last" aria-label={tr('Свойства задачи')}>
          <div className="flex flex-col gap-0.5 rounded-lg border bg-card p-2 text-sm @2xl:sticky @2xl:top-2">
            <Prop label={tr('Исполнитель')}>
              <FacetPicker
                title={tr('Исполнитель')}
                searchPlaceholder={tr('Имя, организация или роль')}
                options={people}
                selected={[task.assignee_id ?? 'none']}
                disabled={!canAssign}
                onChange={(v) => {
                  const next = v[0] === 'none' || !v[0] ? null : v[0]
                  if (next !== task.assignee_id) patch.mutate({ assignee_id: next })
                }}
                trigger={
                  <button type="button" className={fieldBtn} disabled={!canAssign}>
                    {task.assignee ? (
                      <>
                        <UserAvatar name={task.assignee.full_name} className="size-6 text-[10px]" />
                        <span className="truncate">{task.assignee.full_name}</span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">{canAssign ? tr('Назначить…') : tr('Не назначен')}</span>
                    )}
                    {canAssign && <ChevronDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                  </button>
                }
              />
            </Prop>

            <Prop label={tr('Приоритет')}>
              <FacetPicker
                title={tr('Приоритет')}
                options={(['critical', 'high', 'normal', 'low'] as Priority[]).map((p) => ({ value: p, label: PRIORITY_LABELS[p], prefix: <PriorityIcon priority={p} /> }))}
                selected={[task.priority]}
                disabled={!canEdit}
                onChange={(v) => v[0] && v[0] !== task.priority && patch.mutate({ priority: v[0] as Priority })}
                trigger={
                  <button type="button" className={fieldBtn} disabled={!canEdit}>
                    <PriorityLabel priority={task.priority} />
                    {canEdit && <ChevronDown className="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                  </button>
                }
              />
            </Prop>

            <Prop label={tr('Начало')}>
              <DatePicker
                aria-label={tr('Дата начала')}
                className="h-9 w-full justify-start border-transparent bg-transparent px-2 shadow-none hover:bg-muted"
                disabled={!canEdit}
                placeholder={tr('Не задано')}
                max={task.due_date ?? undefined}
                value={task.planned_start ?? ''}
                onChange={(v) => patch.mutate({ planned_start: v || null })}
              />
            </Prop>

            <Prop label={tr('Срок')}>
              <DatePicker
                aria-label={tr('Срок выполнения')}
                className={cn('h-9 w-full justify-start border-transparent bg-transparent px-2 shadow-none hover:bg-muted', due.tone === 'overdue' && 'text-destructive')}
                disabled={!canEdit}
                placeholder={tr('Не задан')}
                min={task.planned_start ?? undefined}
                value={task.due_date ?? ''}
                onChange={(v) => patch.mutate({ due_date: v || null })}
              />
            </Prop>

            <Prop label={tr('Место')}>
              <LocationTreeSelect
                projectId={projectId}
                title={tr('Место')}
                multiple
                values={placeIds}
                disabled={!canEdit}
                onValuesChange={(ids) => {
                  // у замечания место обязательно
                  if (ids.length === 0 && task.type === 'punch') return void toast.error(tr('У замечания должно быть место.'))
                  savePlaces.mutate(ids)
                }}
                trigger={
                  <button
                    type="button"
                    className={cn(fieldBtn, placePaths.length > 1 && 'h-auto items-start py-1.5')}
                    disabled={!canEdit}
                    title={placePaths.map((p) => locationLabel(p, locationRows ?? [])).join('\n') || undefined}
                  >
                    {placePaths.length > 1 ? (
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        {placePaths.map((p) => (
                          <span key={p} className="truncate">
                            {shortLocationLabel(p, locationRows ?? [])}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className={cn('min-w-0 flex-1 truncate', !placePaths.length && 'text-muted-foreground')}>
                        {placePaths.length ? locationLabel(placePaths[0], locationRows ?? []) : canEdit ? tr('Выбрать…') : '—'}
                      </span>
                    )}
                    {canEdit && <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground', placePaths.length > 1 && 'mt-1')} aria-hidden />}
                  </button>
                }
              />
            </Prop>

            <Prop label={tr('Направление')}>
              <FacetPicker
                title={tr('Направление')}
                options={disciplineOptions}
                selected={[task.discipline_id ?? 'none']}
                disabled={!canEdit}
                onChange={(v) => {
                  const next = v[0] === 'none' || !v[0] ? null : v[0]
                  if (next !== task.discipline_id) patch.mutate({ discipline_id: next })
                }}
                trigger={
                  <button type="button" className={fieldBtn} disabled={!canEdit}>
                    {task.discipline ? (
                      <span className="min-w-0 flex-1 truncate">
                        <span className="ident text-muted-foreground">{task.discipline.code}</span> {task.discipline.name}
                      </span>
                    ) : (
                      <span className="flex-1 text-muted-foreground">{canEdit ? tr('Выбрать…') : '—'}</span>
                    )}
                    {canEdit && <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
                  </button>
                }
              />
            </Prop>

            <Prop label={tr('Теги')} align="start">
              <TagsEditor
                tags={task.tags}
                suggestions={(projectTags ?? []).map((t) => t.tag)}
                disabled={!canEdit}
                onChange={(tags) => patch.mutate({ tags })}
              />
            </Prop>

            <HoursRow estimate={task.estimate_hours} spent={task.spent_hours} disabled={!canEdit} onCommit={(p) => patch.mutate(p)} />

            <dl className="mt-1.5 grid grid-cols-[6rem_minmax(0,1fr)] gap-x-2 gap-y-1.5 border-t px-2 pt-3 text-xs text-muted-foreground">
              <dt>{tr('Автор')}</dt>
              <dd className="truncate text-foreground">{task.reporter?.full_name ?? '—'}</dd>
              {task.organization && (
                <>
                  <dt>{tr('Организация')}</dt>
                  <dd className="truncate text-foreground">{task.organization.name}</dd>
                </>
              )}
              <dt>{tr('Создана')}</dt>
              <dd>{createdFmt.format(new Date(task.created_at))}</dd>
              <dt>{tr('Изменена')}</dt>
              <dd title={new Date(task.updated_at).toLocaleString()}>{timeAgo(task.updated_at)}</dd>
              {task.planned_start && task.due_date && (
                <>
                  <dt>{tr('Длительность')}</dt>
                  <dd>
                    {tr('{{n}} дн.', { n: Math.round((new Date(task.due_date).getTime() - new Date(task.planned_start).getTime()) / 86_400_000) + 1 })}
                    {' · '}
                    {formatDay(task.planned_start)} — {formatDay(task.due_date)}
                  </dd>
                </>
              )}
            </dl>
          </div>
        </aside>
      </div>
    </div>
  )
}

/** Строка свойства: подпись слева, значение справа. На очень узкой панели — друг под другом. */
function Prop({ label, children, align = 'center' }: { label: string; children: ReactNode; align?: 'center' | 'start' }) {
  return (
    <div className={cn('grid grid-cols-[6rem_minmax(0,1fr)] gap-x-1', align === 'center' ? 'items-center' : 'items-start')}>
      <span className={cn('px-2 text-xs text-muted-foreground', align === 'start' && 'pt-2.5')}>{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** Название правится на месте и переносится по строкам; Enter сохраняет, Esc отменяет. */
function TitleEditor({ title, canEdit, onSave }: { title: string; canEdit: boolean; onSave: (t: string) => void }) {
  const [value, setValue] = useState(title)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => setValue(title), [title])
  // высота по содержимому
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])

  const commit = () => {
    const next = value.trim().replace(/\s+/g, ' ')
    if (next && next !== title) onSave(next)
    else setValue(title)
  }
  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label={tr('Название задачи')}
      className="-mx-2 w-[calc(100%+1rem)] resize-none overflow-hidden rounded-md border border-transparent bg-transparent px-2 py-1 text-xl font-semibold leading-snug outline-none hover:border-input focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:hover:border-transparent md:text-2xl"
      value={value}
      disabled={!canEdit}
      maxLength={300}
      onChange={(e) => setValue(e.target.value.replace(/\n/g, ' '))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        } else if (e.key === 'Escape') {
          e.stopPropagation() // не закрывать панель, только отменить правку
          setValue(title)
          requestAnimationFrame(() => ref.current?.blur())
        }
      }}
      onBlur={commit}
    />
  )
}

/** Теги чипами: × убирает, Enter или запятая добавляет; подсказки — теги других задач проекта. */
function TagsEditor({ tags, suggestions, disabled, onChange }: { tags: string[]; suggestions: string[]; disabled: boolean; onChange: (tags: string[]) => void }) {
  const [text, setText] = useState('')
  const listId = useId()
  const add = (raw: string) => {
    const parts = raw.split(',').map(normalizeTag).filter(Boolean)
    setText('')
    if (!parts.length) return
    const next = [...new Set([...tags, ...parts])].slice(0, 10)
    if (next.join(',') !== tags.join(',')) onChange(next)
  }
  if (disabled && tags.length === 0) return <span className="block px-2 py-2 text-muted-foreground">—</span>
  return (
    <div className="flex flex-wrap items-center gap-1 px-1 py-1">
      {tags.map((t) => (
        <span key={t} className="inline-flex items-center gap-0.5 rounded-full border bg-muted/40 py-0.5 pl-2 pr-1 text-xs">
          #{t}
          {!disabled && (
            <button type="button" className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={tr('Убрать тег {{tag}}', { tag: t })} onClick={() => onChange(tags.filter((x) => x !== t))}>
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
      {!disabled && tags.length < 10 && (
        <span className="flex min-w-24 flex-1 items-center gap-1 rounded-md px-1 focus-within:bg-muted">
          <Hash className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            list={listId}
            className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            placeholder={tags.length ? tr('ещё тег') : tr('добавить тег')}
            aria-label={tr('Добавить тег')}
            value={text}
            onChange={(e) => (e.target.value.endsWith(',') ? add(e.target.value) : setText(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                add(text)
              } else if (e.key === 'Backspace' && !text && tags.length) onChange(tags.slice(0, -1))
            }}
            onBlur={() => text && add(text)}
          />
          <datalist id={listId}>
            {suggestions.filter((s) => !tags.includes(s)).slice(0, 30).map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </span>
      )}
    </div>
  )
}

/** Оценка и затраченное время с полосой «сколько из оценки израсходовано». */
function HoursRow({
  estimate,
  spent,
  disabled,
  onCommit,
}: {
  estimate: number | null
  spent: number | null
  disabled: boolean
  onCommit: (p: TaskPatch) => void
}) {
  const pct = estimate && spent !== null ? Math.round((spent / estimate) * 100) : null
  return (
    <div className="flex flex-col gap-1.5 px-2 py-1.5">
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {tr('Оценка, ч')}
          <HoursInput label={tr('Оценка в часах')} value={estimate} disabled={disabled} onCommit={(v) => onCommit({ estimate_hours: v })} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {tr('Затрачено, ч')}
          <HoursInput label={tr('Затрачено часов')} value={spent} disabled={disabled} onCommit={(v) => onCommit({ spent_hours: v })} />
        </label>
      </div>
      {pct !== null && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={tr('Израсходовано от оценки')}>
            <div className={cn('h-full rounded-full', pct > 100 ? 'bg-destructive' : 'bg-blue-500')} style={{ width: `${Math.min(pct, 100)}%` }} />
          </div>
          <span className={cn('tabular-nums', pct > 100 && 'font-medium text-destructive')}>{tr('{{n}}% оценки', { n: pct })}</span>
        </div>
      )}
    </div>
  )
}

/** Часы: число с точностью до сотых, сохраняется по уходу из поля. */
function HoursInput({ label, value, disabled, onCommit }: { label: string; value: number | null; disabled: boolean; onCommit: (v: number | null) => void }) {
  return (
    <input
      aria-label={label}
      type="number"
      inputMode="decimal"
      min="0"
      step="0.5"
      disabled={disabled}
      placeholder="—"
      key={String(value)}
      defaultValue={value ?? ''}
      className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
      onBlur={(e) => {
        const raw = e.target.value.trim()
        const next = raw === '' ? null : Math.max(0, Number(raw.replace(',', '.')))
        if (next !== null && Number.isNaN(next)) return
        if (next !== (value ?? null)) onCommit(next)
      }}
    />
  )
}

function BlockedNote({ code, comment }: { code: string; comment: string | null }) {
  const { data: reasons } = useQuery(reasonCodesQuery)
  const name = reasons?.find((r) => r.code === code)?.name ?? code
  return (
    <p className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-800 dark:text-red-200">
      <span className="font-medium">
        {tr('Причина блокировки:')} {name}.
      </span>{' '}
      {comment}
    </p>
  )
}
