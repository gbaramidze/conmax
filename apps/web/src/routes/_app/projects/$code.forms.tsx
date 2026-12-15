import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link, notFound } from '@tanstack/react-router'
import { ArrowRight, ChevronDown, ClipboardPen, Plus, Search, Settings2 } from 'lucide-react'
import { useMemo } from 'react'
import { z } from 'zod'
import { PageSkeleton } from '@/components/page-skeleton'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { meQuery } from '@/features/auth/api'
import { placesText } from '@/features/forms/answers'
import { FORM_STATUSES, formsQuery, formTemplatesQuery, isOpenForm, statusClass, type FormRow } from '@/features/forms/api'
import { PRIORITY_LABELS } from '@/features/forms/schema'
import { locationsQuery } from '@/features/locations/api'
import { myPermissionsQuery, projectByCodeQuery } from '@/features/projects/api'
import { currentLocale } from '@/lib/i18n'
import { tr, trData } from '@/lib/tr'
import { cn } from '@/lib/utils'

// Реестр заполненных форм проекта: что ждёт меня, фильтры, создание. Доки: 04-modules/32-forms.md
const searchSchema = z.object({
  show: z.enum(['open', 'mine', 'closed', 'all']).catch('open').optional(),
  template: z.string().catch('').optional(),
  q: z.string().catch('').optional(),
})

export const Route = createFileRoute('/_app/projects/$code/forms')({
  validateSearch: searchSchema,
  loader: async ({ context: { queryClient }, params }) => {
    const project = await queryClient.ensureQueryData(projectByCodeQuery(params.code))
    if (!project) throw notFound()
    await Promise.all([
      queryClient.ensureQueryData(formsQuery(project.id)),
      queryClient.ensureQueryData(formTemplatesQuery(project.id)),
      queryClient.ensureQueryData(myPermissionsQuery(project.id)),
      queryClient.ensureQueryData(meQuery),
    ])
  },
  pendingComponent: () => <PageSkeleton variant="list" label={tr('Загружаем формы…')} />,
  component: FormsPage,
})

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const overdue = (r: FormRow) => !!r.due_date && r.due_date < today() && ['issued', 'in_progress'].includes(r.status) && r.flow !== 'register'

/** Что от меня ждут по этой форме; null — ничего. */
function myStep(r: FormRow, me: string, canApprove: boolean): string | null {
  if (r.status === 'draft') return r.created_by === me ? tr('допишите и отправьте') : null
  if (r.status === 'approval') return canApprove ? tr('согласуйте') : null
  if (!isOpenForm(r.status)) return null
  if (r.recipients.some((x) => x.user_id === me && !x.acked_at)) return tr('ознакомьтесь')
  if (r.status === 'done' && r.created_by === me) return tr('проверьте и закройте')
  return null
}

function FormsPage() {
  const { code } = Route.useParams()
  const { show = 'open', template = '', q = '' } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { data: project } = useSuspenseQuery(projectByCodeQuery(code))
  const p = project!
  const { data: rows } = useSuspenseQuery(formsQuery(p.id))
  const { data: templates } = useSuspenseQuery(formTemplatesQuery(p.id))
  const { data: perms } = useSuspenseQuery(myPermissionsQuery(p.id))
  const { data: me } = useSuspenseQuery(meQuery)
  const { data: locations = [] } = useQuery(locationsQuery(p.id))
  const canCreate = perms.includes('form.create')
  const canManage = perms.includes('form.manage')
  const canApprove = perms.includes('form.approve')
  const active = templates.filter((t) => t.status === 'active')
  const set = (patch: Partial<z.infer<typeof searchSchema>>) => navigate({ search: (s) => ({ ...s, ...patch }), replace: true })

  const waiting = useMemo(() => rows.flatMap((r) => { const step = myStep(r, me.id, canApprove); return step ? [{ r, step }] : [] }), [rows, me.id, canApprove])
  const open = rows.filter((r) => r.status !== 'draft' && isOpenForm(r.status) && !(r.flow === 'register' && r.status === 'issued'))
  const late = rows.filter(overdue)
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const mine = new Set(waiting.map((w) => w.r.id))
    return rows.filter(
      (r) =>
        (show === 'all' || (show === 'mine' ? mine.has(r.id) || r.created_by === me.id : show === 'open' ? isOpenForm(r.status) : !isOpenForm(r.status))) &&
        (!template || r.template_id === template) &&
        (!needle || `${r.key ?? ''} ${r.title} ${r.author?.full_name ?? ''}`.toLowerCase().includes(needle)),
    )
  }, [rows, show, template, q, waiting, me.id])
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
                    <span className="font-medium">{r.key ?? trData(r.template_name)}</span> {r.title || tr('без темы')}
                  </span>
                  <span className="shrink-0 text-muted-foreground">{step}</span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          {waiting.length > 5 && show !== 'mine' && (
            <button type="button" onClick={() => set({ show: 'mine' })} className="min-h-9 px-1 text-sm underline underline-offset-4">
              {tr('Показать все')}
            </button>
          )}
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label={tr('Показать')} className="flex rounded-md border bg-background p-0.5">
          {tabs.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={show === t.value}
              onClick={() => set({ show: t.value === 'open' ? undefined : t.value })}
              className={cn('min-h-10 rounded px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8', show === t.value ? 'bg-muted font-medium' : 'text-muted-foreground hover:text-foreground')}
            >
              {t.label}
            </button>
          ))}
        </div>
        {templates.length > 1 && (
          <select aria-label={tr('Форма')} value={template} onChange={(e) => set({ template: e.target.value || undefined })} className="h-11 max-w-56 rounded-md border bg-background px-2 text-sm sm:h-9">
            <option value="">{tr('Все формы')}</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {trData(t.name)}
              </option>
            ))}
          </select>
        )}
        <label className="flex h-11 min-w-48 flex-1 items-center gap-2 rounded-md border bg-background px-3 focus-within:ring-2 focus-within:ring-ring sm:h-9 sm:max-w-72">
          <Search className="size-4 text-muted-foreground" aria-hidden />
          <input value={q} onChange={(e) => set({ q: e.target.value || undefined })} placeholder={tr('Номер, тема, автор')} aria-label={tr('Поиск')} className="min-w-0 flex-1 bg-transparent text-base outline-none md:text-sm" />
        </label>
      </div>

      {shown.length === 0 ? (
        <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground shadow-soft">
          {rows.length === 0 ? tr('Заполненных форм пока нет.') : tr('По этим условиям форм нет.')}
        </div>
      ) : (
        <ul className="divide-y rounded-lg border bg-card shadow-soft">
          {shown.map((r) => {
            const place = r.whole_project ? tr('Весь проект') : r.location_ids.length > 30 ? tr('Мест: {{n}}', { n: r.location_ids.length }) : placesText(r.location_ids, locations)
            const acked = r.recipients.filter((x) => x.acked_at).length
            return (
              <li key={r.id}>
                <Link to="/projects/$code/form/$id" params={{ code, id: r.id }} className="flex flex-wrap items-start gap-x-4 gap-y-1.5 p-3 outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring sm:flex-nowrap">
                  <span className="ident w-20 shrink-0 pt-0.5 text-sm text-muted-foreground">{r.key ?? '—'}</span>
                  <span className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
                    <span className="font-medium">{r.title || tr('Без темы')}</span>
                    <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                      {templates.length > 1 && <span>{trData(r.template_name)}</span>}
                      {place && <span>{place}</span>}
                      <span>{r.author?.full_name}</span>
                      <span>{day(r.issued_at ?? r.created_at)}</span>
                      {r.recipients.length > 1 && <span>{tr('ознакомились {{a}} из {{b}}', { a: acked, b: r.recipients.length })}</span>}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-wrap items-center gap-2 text-xs">
                    {(r.priority === 'urgent' || r.priority === 'critical') && (
                      <span className={cn('rounded-full px-2 py-0.5 font-medium', r.priority === 'critical' ? 'bg-destructive text-white dark:text-black' : 'bg-signal text-signal-foreground')}>{PRIORITY_LABELS[r.priority]}</span>
                    )}
                    {r.due_date && <span className={cn('tabular-nums', overdue(r) ? 'font-medium text-destructive' : 'text-muted-foreground')}>{overdue(r) ? tr('просрочено, {{d}}', { d: day(r.due_date) }) : tr('до {{d}}', { d: day(r.due_date) })}</span>}
                    <span className={cn('rounded-full border px-2 py-0.5', statusClass(r.status))}>{FORM_STATUSES[r.status]}</span>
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
