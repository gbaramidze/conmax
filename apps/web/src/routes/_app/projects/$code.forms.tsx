import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link, notFound } from '@tanstack/react-router'
import { ArrowRight, ChevronDown, ClipboardPen, Lock, Plus, Settings2 } from 'lucide-react'
import { useCallback, useMemo } from 'react'
import { PageSkeleton } from '@/components/page-skeleton'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { meQuery } from '@/features/auth/api'
import { disciplinesQuery } from '@/features/disciplines/api'
import { placesText } from '@/features/forms/answers'
import { formsQuery, formStatus, formTemplatesQuery, isOpenForm, type FormRow } from '@/features/forms/api'
import { formTitle } from '@/features/forms/leave'
import { FormFilters, useFormFacets } from '@/features/forms/list-filters'
import { CLEARED_FORM_FILTERS, formFilterCount, formMatcher, formSearchSchema, overdue, viewStatuses, type FormSearch, type FormView } from '@/features/forms/list-search'
import { PRIORITY_LABELS } from '@/features/forms/schema'
import { locationsQuery } from '@/features/locations/api'
import { myPermissionsQuery, projectByCodeQuery, projectMembersQuery } from '@/features/projects/api'
import { joinList, splitList } from '@/features/tasks/list-search'
import { currentLocale } from '@/lib/i18n'
import { tr, trData } from '@/lib/tr'
import { cn } from '@/lib/utils'

// Реестр заполненных форм проекта: что ждёт меня, фильтры, создание. Доки: 04-modules/32-forms.md
export const Route = createFileRoute('/_app/projects/$code/forms')({
  validateSearch: formSearchSchema,
  loader: async ({ context: { queryClient }, params }) => {
    const project = await queryClient.ensureQueryData(projectByCodeQuery(params.code))
    if (!project) throw notFound()
    await Promise.all([
      queryClient.ensureQueryData(formsQuery(project.id)),
      queryClient.ensureQueryData(formTemplatesQuery(project.id)),
      queryClient.ensureQueryData(myPermissionsQuery(project.id)),
      queryClient.ensureQueryData(meQuery),
      // по ролям участников видно, что ждёт моего согласования
      queryClient.ensureQueryData(projectMembersQuery(project.id)),
    ])
  },
  pendingComponent: () => <PageSkeleton variant="list" label={tr('Загружаем формы…')} />,
  component: FormsPage,
})

/** Что от меня ждут по этой форме; null — ничего. */
function myStep(r: FormRow, me: string, canApprove: (r: FormRow) => boolean): string | null {
  if (r.status === 'draft') return r.created_by === me ? tr('допишите и отправьте') : null
  if (r.status === 'approval') return canApprove(r) ? tr('согласуйте') : null
  if (r.status === 'closed' || r.status === 'cancelled') return null
  if (r.recipients.some((x) => x.user_id === me && !x.acked_at)) return tr('ознакомьтесь')
  if (r.status === 'done' && r.created_by === me) return tr('проверьте и закройте')
  return null
}

/** Один и тот же пустой список, чтобы пересчёт не шёл при каждой отрисовке */
const NONE: never[] = []

function FormsPage() {
  const { code } = Route.useParams()
  const search = Route.useSearch()
  const show: FormView = search.show ?? 'open'
  const navigate = Route.useNavigate()
  const { data: project } = useSuspenseQuery(projectByCodeQuery(code))
  const p = project!
  const { data: rows } = useSuspenseQuery(formsQuery(p.id))
  const { data: templates } = useSuspenseQuery(formTemplatesQuery(p.id))
  const { data: perms } = useSuspenseQuery(myPermissionsQuery(p.id))
  const { data: me } = useSuspenseQuery(meQuery)
  const { data: locations = NONE } = useQuery(locationsQuery(p.id))
  const { data: disciplines = NONE } = useQuery(disciplinesQuery(p.id))
  const canCreate = perms.includes('form.create')
  const canManage = perms.includes('form.manage')
  const { data: members } = useSuspenseQuery(projectMembersQuery(p.id))
  // если в форме названы роли, согласуют только они
  const canApprove = useCallback(
    (r: FormRow) => (r.approvers?.length ? members.some((m) => m.user?.id === me.id && m.role && r.approvers!.includes(m.role.id)) : perms.includes('form.approve')),
    [members, me.id, perms],
  )
  const active = templates.filter((t) => t.status === 'active')
  const set = useCallback((patch: Partial<FormSearch>) => void navigate({ search: (s) => ({ ...s, ...patch }), replace: true }), [navigate])
  // статус, которого на новой вкладке не бывает, убираем: иначе список молча окажется пустым
  const setView = (v: FormView) => set({ show: v === 'open' ? undefined : v, status: joinList(splitList(search.status).filter((s) => (viewStatuses(v) as string[]).includes(s))) })

  const waiting = useMemo(() => rows.flatMap((r) => { const step = myStep(r, me.id, canApprove); return step ? [{ r, step }] : [] }), [rows, me.id, canApprove])
  const open = rows.filter((r) => r.status !== 'draft' && isOpenForm(r))
  const late = rows.filter((r) => overdue(r))
  const { shown, elsewhere } = useMemo(() => {
    const mine = new Set(waiting.map((w) => w.r.id))
    const found = rows.filter(formMatcher(search, { locations, disciplines }))
    const inView = found.filter((r) => show === 'all' || (show === 'mine' ? mine.has(r.id) || r.created_by === me.id : show === 'open' ? isOpenForm(r) : !isOpenForm(r)))
    return { shown: inView, elsewhere: found.length - inView.length }
  }, [rows, search, show, locations, disciplines, waiting, me.id])
  const sources = useMemo(() => ({ rows, templates, locations, disciplines, me: me.id }), [rows, templates, locations, disciplines, me.id])
  const facets = useFormFacets(search, show, sources, set)
  const filtered = formFilterCount(search) > 0 || !!search.q
  const dateFmt = new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'short' })
  const day = (s: string) => dateFmt.format(new Date(s.length === 10 ? `${s}T00:00:00` : s))

  const create =
    !canCreate || active.length === 0 ? null : active.length === 1 ? (
      <Button asChild>
        <Link to="/projects/$code/form/$id" params={{ code, id: 'new' }} search={{ template: active[0].id }}>
          <Plus /> {trData(active[0].name)}
        </Link>
      </Button>
    ) : (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button>
            <Plus /> {tr('Заполнить форму')} <ChevronDown className="opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {active.map((t) => (
            <DropdownMenuItem key={t.id} asChild>
              <Link to="/projects/$code/form/$id" params={{ code, id: 'new' }} search={{ template: t.id }}>
                <span className="flex min-w-0 flex-col">
                  <span>{trData(t.name)}</span>
                  {t.description && <span className="text-xs text-muted-foreground">{trData(t.description)}</span>}
                </span>
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )

  // форм ещё нет: объясняем и ведём к первой
  if (templates.length === 0 && rows.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">{tr('Формы')}</h1>
        <div className="flex flex-col items-start gap-3 rounded-lg border bg-card p-6 shadow-soft">
          <ClipboardPen className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-lg font-medium">{tr('Форм пока нет')}</p>
          <p className="max-w-prose text-sm text-muted-foreground">
            {me.is_external ? tr('Здесь появятся формы, которые вам направят: их нужно прочитать, выполнить и отметить.') : tr('Форма — это документ с номером: его заполняют на площадке, он сразу приходит всем, кого касается, и закрывается после проверки. Начните с готовой Site Instruction или соберите свою.')}
          </p>
          {canManage ? (
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <Link to="/projects/$code/form-setup" params={{ code }} search={{ edit: 'sample' }}>
                  <Plus /> {tr('Добавить Site Instruction')}
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link to="/projects/$code/form-setup" params={{ code }} search={{ edit: 'new' }}>
                  {tr('Собрать свою форму')}
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link to="/projects/$code/form-setup" params={{ code }} search={{ edit: 'leave' }}>
                  {tr('Заявление на отпуск')}
                </Link>
              </Button>
            </div>
          ) : (
            !me.is_external && <p className="text-sm">{tr('Формы добавляет руководитель проекта.')}</p>
          )}
        </div>
      </div>
    )
  }

  const tabs = [
    { value: 'open', label: tr('Открытые') },
    { value: 'mine', label: tr('Мои') },
    { value: 'closed', label: tr('Закрытые') },
    { value: 'all', label: tr('Все') },
  ] as const

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{tr('Формы')}</h1>
          <p className="text-sm text-muted-foreground">
            {open.length === 0 ? tr('Открытых форм нет.') : tr('Открыто: {{n}}.', { n: open.length })} {late.length > 0 && <span className="font-medium text-destructive">{tr('Просрочено: {{n}}.', { n: late.length })}</span>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && (
            <Button asChild variant="outline">
              <Link to="/projects/$code/form-setup" params={{ code }}>
                <Settings2 /> {tr('Настройка форм')}
              </Link>
            </Button>
          )}
          {create}
        </div>
      </div>

      {waiting.length > 0 && (
        <section className="rounded-lg border bg-card p-3 shadow-soft" aria-labelledby="forms-waiting">
          <h2 id="forms-waiting" className="px-1 pb-1 text-sm font-semibold">
            {tr('Ждут вас: {{n}}', { n: waiting.length })}
          </h2>
          <ul>
            {waiting.slice(0, 5).map(({ r, step }) => (
              <li key={r.id}>
                <Link to="/projects/$code/form/$id" params={{ code, id: r.id }} className="flex min-h-11 items-center gap-3 rounded-md px-1 py-1.5 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{r.key ?? trData(r.template_name)}</span> {formTitle(r.title) || tr('без темы')}
                  </span>
                  <span className="shrink-0 text-muted-foreground">{step}</span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          {waiting.length > 5 && show !== 'mine' && (
            <button type="button" onClick={() => setView('mine')} className="min-h-9 px-1 text-sm underline underline-offset-4">
              {tr('Показать все')}
            </button>
          )}
        </section>
      )}

      <div className="flex flex-col items-start gap-3">
        <div role="tablist" aria-label={tr('Показать')} className="flex rounded-md border bg-background p-0.5">
          {tabs.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={show === t.value}
              onClick={() => setView(t.value)}
              className={cn('min-h-10 rounded px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8', show === t.value ? 'bg-muted font-medium' : 'text-muted-foreground hover:text-foreground')}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {rows.length > 0 && <FormFilters facets={facets} search={search} set={set} found={shown.length} />}

      {shown.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border bg-card p-6 text-sm text-muted-foreground shadow-soft">
          {rows.length === 0 ? tr('Заполненных форм пока нет.') : tr('По этим условиям форм нет.')}
          {filtered && (
            <div className="flex flex-wrap gap-2">
              {elsewhere > 0 && (
                <Button variant="outline" onClick={() => setView('all')}>
                  {tr('Показать на вкладке «Все»: {{n}}', { n: elsewhere })}
                </Button>
              )}
              <Button variant="outline" onClick={() => set(CLEARED_FORM_FILTERS)}>
                {tr('Сбросить фильтры')}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <ul className="divide-y rounded-lg border bg-card shadow-soft">
          {shown.map((r) => {
            const place = r.whole_project ? tr('Весь проект') : r.location_ids.length > 30 ? tr('Мест: {{n}}', { n: r.location_ids.length }) : placesText(r.location_ids, locations)
            const status = formStatus(r)
            const acked = r.recipients.filter((x) => x.acked_at).length
            return (
              <li key={r.id}>
                <Link to="/projects/$code/form/$id" params={{ code, id: r.id }} className="flex flex-wrap items-start gap-x-4 gap-y-1.5 p-3 outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring sm:flex-nowrap">
                  <span className="ident w-20 shrink-0 pt-0.5 text-sm text-muted-foreground">{r.key ?? '—'}</span>
                  <span className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
                    <span className="font-medium">
                      {formTitle(r.title) || tr('Без темы')}
                      {r.private && <Lock className="ml-1.5 inline size-3.5 align-[-0.1em] text-muted-foreground" role="img" aria-label={tr('Закрытая форма')} />}
                    </span>
                    <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      {templates.length > 1 && <span>{trData(r.template_name)}</span>}
                      {place && <span>{place}</span>}
                      <span>{r.author?.full_name}</span>
                      <span>{day(r.issued_at ?? r.created_at)}</span>
                      {r.recipients.length > 1 && <span>{tr('ознакомились {{a}} из {{b}}', { a: acked, b: r.recipients.length })}</span>}
                    </span>
                  </span>
                  <span className="flex max-w-full shrink-0 flex-wrap items-center gap-2 text-xs">
                    {(r.priority === 'urgent' || r.priority === 'critical') && (
                      <span className={cn('rounded-full px-2 py-0.5 font-medium', r.priority === 'critical' ? 'bg-destructive text-white dark:text-black' : 'bg-signal text-signal-foreground')}>{PRIORITY_LABELS[r.priority]}</span>
                    )}
                    {r.due_date && <span className={cn('tabular-nums', overdue(r) ? 'font-medium text-destructive' : 'text-muted-foreground')}>{overdue(r) ? tr('просрочено, {{d}}', { d: day(r.due_date) }) : tr('до {{d}}', { d: day(r.due_date) })}</span>}
                    <span className={cn('rounded-full border px-2 py-0.5', status.className)}>{status.label}</span>
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
