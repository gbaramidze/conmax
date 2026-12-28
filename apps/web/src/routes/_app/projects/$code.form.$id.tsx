import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link, notFound, useBlocker } from '@tanstack/react-router'
import { ArrowLeft, Building2, Check, Download, Loader2, Lock, Mail, Play, RotateCcw, Send, ShieldCheck, Trash2, Undo2, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { PageSkeleton } from '@/components/page-skeleton'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ActivityFeed } from '@/features/activity/activity-feed'
import { signedUrlQuery } from '@/features/activity/api'
import { AttachmentThumb } from '@/features/activity/attachment-thumb'
import { meQuery } from '@/features/auth/api'
import { orgOverviewQuery } from '@/features/contractors/api'
import { locationsQuery } from '@/features/locations/api'
import { FormAnswers, useAnswerText } from '@/features/forms/answers'
import {
  deleteForm,
  formError,
  formQuery,
  formStatus,
  formTemplatesQuery,
  saveForm,
  stepForm,
  submitForm,
  type FormAction,
  type FormFile,
  type FormRecord,
} from '@/features/forms/api'
import { FormFields } from '@/features/forms/fields'
import { formTitle, leaveField, leaveUsedQuery, withLeaveTitle, type LeaveValue } from '@/features/forms/leave'
import { missingFields, needsApproval, PRIORITY_LABELS, type Answers, type FormSchema, type RecipientsValue } from '@/features/forms/schema'
import { useWriteLetter } from '@/features/mail/mailto'
import { UserAvatar } from '@/features/profile/avatar'
import { myPermissionsQuery, projectByCodeQuery, projectMembersQuery } from '@/features/projects/api'
import { downloadFile } from '@/lib/download'
import { currentLocale } from '@/lib/i18n'
import { tr, trData } from '@/lib/tr'
import { cn } from '@/lib/utils'

// Одна форма: черновик — заполнение, остальное — карточка с ходом, получателями и обсуждением. `/form/new?template=` — новая.
export const Route = createFileRoute('/_app/projects/$code/form/$id')({
  validateSearch: z.object({ template: z.string().optional().catch(undefined) }),
  loader: async ({ context: { queryClient }, params }) => {
    const project = await queryClient.ensureQueryData(projectByCodeQuery(params.code))
    if (!project) throw notFound()
    await Promise.all([
      queryClient.ensureQueryData(meQuery),
      queryClient.ensureQueryData(myPermissionsQuery(project.id)),
      params.id === 'new' ? queryClient.ensureQueryData(formTemplatesQuery(project.id)) : queryClient.ensureQueryData(formQuery(project.id, params.id)),
    ])
  },
  pendingComponent: () => <PageSkeleton variant="detail" label={tr('Загружаем форму…')} />,
  component: FormPage,
})

function Missing({ code }: { code: string }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border bg-card p-6">
      <p className="font-medium">{tr('Форма не найдена')}</p>
      <p className="text-sm text-muted-foreground">{tr('Возможно, её удалили или у вас нет к ней доступа.')}</p>
      <Link to="/projects/$code/forms" params={{ code }} className="text-sm font-medium underline underline-offset-4">
        {tr('К списку форм')}
      </Link>
    </div>
  )
}

function FormPage() {
  const { code, id } = Route.useParams()
  const { template } = Route.useSearch()
  const { data: project } = useSuspenseQuery(projectByCodeQuery(code))
  const p = project!
  const isNew = id === 'new'
  const { data: record } = useQuery({ ...formQuery(p.id, id), enabled: !isNew })
  const { data: templates } = useQuery({ ...formTemplatesQuery(p.id), enabled: isNew })
  const { data: me } = useSuspenseQuery(meQuery)

  if (isNew) {
    const t = templates?.find((x) => x.id === template && x.status === 'active')
    if (!t) return <Missing code={code} />
    return <Editor key={t.id} projectId={p.id} code={code} templateId={t.id} name={t.name} schema={t.schema} record={null} />
  }
  if (!record) return <Missing code={code} />
  if (record.status === 'draft' && record.created_by === me.id) return <Editor key={record.id} projectId={p.id} code={code} templateId={record.template_id} name={record.template_name} schema={record.schema} record={record} />
  return <Card projectId={p.id} code={code} projectName={p.name} record={record} meId={me.id} />
}

function Back({ code }: { code: string }) {
  return (
    <Link to="/projects/$code/forms" params={{ code }} className="inline-flex min-h-9 items-center gap-1.5 self-start rounded text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
      <ArrowLeft className="size-4" /> {tr('Формы')}
    </Link>
  )
}

/** Заполнение: черновик можно сохранить с пустыми полями, при отправке обязательные проверяются. */
function Editor({ projectId, code, templateId, name, schema, record }: { projectId: string; code: string; templateId: string; name: string; schema: FormSchema; record: FormRecord | null }) {
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const [id, setId] = useState(record?.id ?? null)
  const [data, setData] = useState<Answers>(() => {
    if (record) return record.data
    const pr = schema.fields.find((f) => f.type === 'priority')
    return pr ? { [pr.id]: 'normal' } : {}
  })
  const [files, setFiles] = useState<FormFile[]>(record?.files ?? [])
  const [dirty, setDirty] = useState(false)
  const [checked, setChecked] = useState(false)
  const [removing, setRemoving] = useState(false)
  const missing = missingFields(schema, data, files.length)
  const approval = needsApproval(schema, data)
  const sends = schema.recipients.roles.length > 0 || schema.fields.some((f) => f.type === 'recipients')
  const returned = record?.events.filter((e) => e.action === 'return').at(-1)

  const blocker = useBlocker({ shouldBlockFn: () => dirty, withResolver: true, enableBeforeUnload: () => dirty })
  const persist = async () => {
    const saved = await saveForm({ template: templateId, id, data, files })
    setId(saved)
    setDirty(false)
    return saved
  }
  // ждём только саму форму, списки обновляются в фоне
  const refresh = async (formId?: string) => {
    void queryClient.invalidateQueries({ queryKey: ['forms', projectId, 'list'] })
    if (formId) await queryClient.fetchQuery({ ...formQuery(projectId, formId), staleTime: 0 })
  }
  const save = useMutation({
    mutationFn: persist,
    onSuccess: async (saved) => {
      await refresh(saved)
      toast.success(tr('Черновик сохранён'))
      if (!record) void navigate({ to: '/projects/$code/form/$id', params: { code, id: saved }, search: {}, replace: true, ignoreBlocker: true })
    },
    onError: (e) => toast.error(formError(e)),
  })
  const send = useMutation({
    mutationFn: async () => {
      const saved = await persist()
      return { saved, result: await submitForm(saved) }
    },
    onSuccess: async ({ saved, result }) => {
      await refresh(saved)
      toast.success(result === 'approval' ? tr('Отправлено на согласование') : tr('Форма выдана, получатели уведомлены'))
      void navigate({ to: '/projects/$code/form/$id', params: { code, id: saved }, search: {}, replace: true, ignoreBlocker: true })
    },
    onError: (e) => toast.error(formError(e)),
  })
  const remove = useMutation({
    mutationFn: () => deleteForm(id!),
    onSuccess: async () => {
      setDirty(false)
      void navigate({ to: '/projects/$code/forms', params: { code }, search: {}, ignoreBlocker: true })
      await refresh()
      toast.success(tr('Черновик удалён'))
    },
    onError: (e) => toast.error(formError(e)),
  })
  const busy = save.isPending || send.isPending || remove.isPending
  const trySend = () => {
    setChecked(true)
    if (missing.length === 0) return send.mutate()
    toast.error(tr('Не заполнено: {{list}}', { list: missing.map((f) => trData(f.label)).join(', ') }))
    document.getElementById(`field-${missing[0].id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <Back code={code} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-2xl font-semibold">{trData(name)}</h1>
        <span className="text-sm text-muted-foreground">{record?.key ?? tr('номер появится после отправки')}</span>
      </div>
      {returned && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <p className="font-medium">{tr('Возвращено на доработку')}</p>
          {returned.note && <p className="whitespace-pre-wrap">{returned.note}</p>}
        </div>
      )}
      <form
        className="rounded-lg border bg-card p-4 shadow-soft sm:p-6"
        onSubmit={(e) => {
          e.preventDefault()
        }}
      >
        <FormFields
          projectId={projectId}
          schema={schema}
          data={data}
          files={files}
          invalid={checked ? new Set(missing.map((f) => f.id)) : undefined}
          onChange={(key, v) => {
            setData((d) => withLeaveTitle(schema, { ...d, [key]: v }))
            setDirty(true)
          }}
          onFiles={(update) => {
            setFiles(update)
            setDirty(true)
          }}
        />
      </form>
      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 shadow-soft lg:bottom-4">
        <p className="min-w-0 flex-1 basis-56 text-sm text-muted-foreground">
          {schema.private && <Lock className="mr-1.5 inline size-3.5 align-[-0.1em]" aria-hidden />}
          {schema.private
            ? approval ? (sends ? tr('Закрытая форма: её увидят только вы и согласующие, а после решения и получатели.') : tr('Закрытая форма: её увидят только вы и согласующие.')) : tr('Закрытая форма: её увидят только вы и получатели.')
            : approval ? tr('Сначала форма уйдёт на согласование, получатели увидят её после.') : tr('Форма сразу уйдёт всем получателям.')}
        </p>
        {id && !record?.key && (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setRemoving(true)}>
            <Trash2 /> {tr('Удалить')}
          </Button>
        )}
        <Button type="button" variant="outline" disabled={busy} onClick={() => save.mutate()}>
          {tr('Сохранить черновик')}
        </Button>
        <Button type="button" disabled={busy} onClick={trySend}>
          {send.isPending ? <Loader2 className="animate-spin" /> : <Send />} {approval ? tr('На согласование') : tr('Выдать')}
        </Button>
      </div>

      <Dialog open={removing} onOpenChange={setRemoving}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{tr('Удалить черновик?')}</DialogTitle>
            <DialogDescription>{tr('Заполненное пропадёт, вернуть его будет нельзя.')}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setRemoving(false)}>
              {tr('Отмена')}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => remove.mutate()}>
              {tr('Удалить')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={blocker.status === 'blocked'} onOpenChange={(o) => !o && blocker.reset?.()}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{tr('Уйти без сохранения?')}</DialogTitle>
            <DialogDescription>{tr('Последние изменения в форме не сохранены.')}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => blocker.proceed?.()}>
              {tr('Уйти')}
            </Button>
            <Button onClick={() => blocker.reset?.()}>{tr('Остаться')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

const EVENT_TEXT: Record<string, string> = {
  created: tr('Создан черновик'),
  submitted: tr('Отправлено на согласование'),
  approve: tr('Согласовано'),
  return: tr('Возвращено автору'),
  issued: tr('Выдано получателям'),
  start: tr('Работа начата'),
  done: tr('Работа выполнена'),
  reopen: tr('Не принято, возвращено в работу'),
  close: tr('Проверено и закрыто'),
  cancel: tr('Отменено'),
}
const NOTE_DIALOG: Partial<Record<FormAction, { title: string; hint: string; label: string; required: boolean; button: string }>> = {
  return: { title: tr('Вернуть автору'), hint: tr('Автор увидит причину и сможет исправить форму.'), label: tr('Что исправить'), required: true, button: tr('Вернуть') },
  done: { title: tr('Работа выполнена'), hint: tr('Автор проверит и закроет форму.'), label: tr('Комментарий (необязательно)'), required: false, button: tr('Выполнено') },
  reopen: { title: tr('Вернуть в работу'), hint: tr('Исполнители получат уведомление с причиной.'), label: tr('Что не принято'), required: true, button: tr('Вернуть в работу') },
  close: { title: tr('Закрыть форму'), hint: tr('Закрывайте только после проверки на месте.'), label: tr('Комментарий (необязательно)'), required: false, button: tr('Закрыть форму') },
  cancel: { title: tr('Отменить форму'), hint: tr('Номер останется в списке, получатели узнают об отмене.'), label: tr('Причина'), required: true, button: tr('Отменить форму') },
}
const REJECT = { title: tr('Отказать'), hint: tr('Автор получит уведомление с причиной. Чтобы он мог исправить форму, верните её автору.'), label: tr('Причина'), required: true, button: tr('Отказать') }

function Card({ projectId, code, projectName, record: r, meId }: { projectId: string; code: string; projectName: string; record: FormRecord; meId: string }) {
  const queryClient = useQueryClient()
  const { data: me } = useSuspenseQuery(meQuery)
  const { data: perms } = useSuspenseQuery(myPermissionsQuery(projectId))
  const { data: members } = useQuery(projectMembersQuery(projectId))
  const text = useAnswerText(projectId, r.schema)
  const [dialog, setDialog] = useState<FormAction | null>(null)
  const [note, setNote] = useState('')
  const [verified, setVerified] = useState(false)
  const [docsOk, setDocsOk] = useState(false)
  const [printing, setPrinting] = useState<'pdf' | 'letter' | null>(null)
  const writeLetter = useWriteLetter()

  const approvers = r.schema.approval.roles ?? []
  const author = r.created_by === meId
  const boss = approvers.length > 0 ? !!members?.some((m) => m.user?.id === meId && m.role && approvers.includes(m.role.id)) : perms.includes('form.approve')
  const mine = r.recipients.find((x) => x.user_id === meId)
  const executor = !!mine || r.orgs.some((o) => o.organization_id === me.organization_id)
  const track = r.schema.flow !== 'register'
  const status = formStatus({ ...r, flow: r.schema.flow })
  // отменить чужую форму до согласования — значит отказать
  const rejecting = r.status === 'approval' && !author
  const can = (a: FormAction) =>
    a === 'approve' ? r.status === 'approval' && boss
    : a === 'return' ? r.status === 'approval' && (boss || author)
    : a === 'start' ? r.status === 'issued' && track && (executor || author || boss)
    : a === 'done' ? (r.status === 'issued' || r.status === 'in_progress') && track && (executor || author || boss)
    : a === 'reopen' || a === 'close' ? r.status === 'done' && (author || boss)
    : a === 'cancel' ? ['approval', 'issued', 'in_progress', 'done'].includes(r.status) && (author || boss)
    : !!mine && !mine.acked_at && r.status !== 'cancelled'

  const step = useMutation({
    mutationFn: (a: FormAction) => stepForm(r.id, a, note, verified && docsOk),
    onSuccess: async () => {
      setDialog(null)
      setNote('')
      void queryClient.invalidateQueries({ queryKey: ['forms', projectId, 'list'] })
      await queryClient.invalidateQueries({ queryKey: ['forms', projectId, 'record', r.id] })
    },
    onError: (e) => toast.error(formError(e)),
  })
  const dateTime = new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const shown = r.files.filter((f) => f.file)
  // согласовано, а рассылать некому: второй строки «Выдано получателям» не нужно
  const events = r.approved_at && r.recipients.length + r.orgs.length === 0 ? r.events.filter((e) => e.action !== 'issued') : r.events
  // пока форму не согласовали, получателей в базе ещё нет: показываем выбранных автором
  const { data: orgs } = useQuery({ ...orgOverviewQuery(projectId), enabled: r.status === 'approval' })
  const chosen = r.data[r.schema.fields.find((f) => f.type === 'recipients')?.id ?? ''] as Partial<RecipientsValue> | undefined
  const planned =
    r.status === 'approval'
      ? [
          ...(chosen?.orgs ?? []).map((id) => orgs?.find((o) => o.organization_id === id)?.name),
          ...(members ?? []).filter((m, i, all) => m.user && ((m.role && r.schema.recipients.roles.includes(m.role.id)) || chosen?.users?.includes(m.user.id)) && all.findIndex((x) => x.user?.id === m.user!.id) === i).map((m) => m.user!.full_name),
        ].filter((x): x is string => !!x)
      : []

  const urlOf = (storageKey: string) => queryClient.fetchQuery(signedUrlQuery(storageKey))
  /** Заявление на отпуск печатается по своему бланку, остальные формы — по общему. */
  const buildLeave = async (leave: LeaveValue) => {
    const { buildLeavePdf } = await import('@/features/forms/leave-pdf')
    const [people, used] = await Promise.all([queryClient.ensureQueryData(projectMembersQuery(projectId)), queryClient.fetchQuery(leaveUsedQuery(projectId, Number(leave.from!.slice(0, 4)), r.id))])
    return buildLeavePdf({ record: r, authorRole: trData(people.find((m) => m.user?.id === r.created_by)?.role?.name), used, text, urlOf })
  }
  const buildCommon = async () => {
    const { buildFormPdf } = await import('@/features/forms/pdf')
    const [locations, people, projectOrgs] = await Promise.all([
      queryClient.ensureQueryData(locationsQuery(projectId)),
      queryClient.ensureQueryData(projectMembersQuery(projectId)),
      // подрядчик видит только себя: список остальных ему не отдаём
      me.is_external ? [] : queryClient.ensureQueryData(orgOverviewQuery(projectId)),
    ])
    const always = r.schema.recipients.roles
    const waiting = r.status === 'approval'
    // пока форму не согласовали, в базе ещё нет получателей: берём выбранных автором
    const sentOrgs = new Map(waiting ? (chosen?.orgs ?? []).map((id) => [id, projectOrgs.find((o) => o.organization_id === id)?.name ?? '']) : r.orgs.map((o) => [o.organization_id, o.organization?.name ?? '']))
    const names = new Map(projectOrgs.filter((o) => o.kind !== 'own').map((o) => [o.organization_id, o.name]))
    for (const [id, name] of sentOrgs) if (name) names.set(id, name)
    const roleOf = (id: string) => people.find((m) => m.user?.id === id)?.role
    return buildFormPdf({
      locations,
      record: r,
      projectName,
      projectCode: code,
      text,
      urlOf,
      authorRole: trData(roleOf(r.created_by)?.name),
      mandatory: [...new Set(people.filter((m) => m.user && m.role && always.includes(m.role.id)).map((m) => trData(m.role!.name)))],
      contractors: [...names.entries()].map(([id, label]) => ({ label, on: sentOrgs.has(id) })).sort((a, b) => a.label.localeCompare(b.label)),
      others: [
        ...new Set(
          waiting
            ? (chosen?.users ?? []).map((id) => people.find((m) => m.user?.id === id)?.user?.full_name)
            : r.recipients.filter((x) => x.source !== 'org' && x.source !== 'role').map((x) => x.user?.full_name),
        ),
      ].filter((x): x is string => !!x),
    })
  }
  /** Собрать PDF и скачать его или сразу открыть с ним новое письмо. */
  const pdf = async (use: 'pdf' | 'letter') => {
    setPrinting(use)
    try {
      const leave = leaveField(r.schema)
      const blob = leave ? await buildLeave(r.data[leave.id] as LeaveValue) : await buildCommon()
      const name = `${r.key ?? 'form'} ${formTitle(r.title)}`
      const file = new File([blob], name.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 100) + '.pdf', { type: 'application/pdf' })
      if (use === 'pdf') downloadFile(file)
      else writeLetter({ subject: `${code}: ${name}`, files: [file] })
    } catch (e) {
      console.error(e)
      toast.error(tr('Не удалось собрать PDF. Попробуйте ещё раз.'))
    } finally {
      setPrinting(null)
    }
  }
  const d = dialog === 'cancel' && rejecting ? REJECT : dialog ? NOTE_DIALOG[dialog] : undefined
  const next =
    r.status === 'approval'
      ? !track ? (boss ? tr('Проверьте и примите решение.') : tr('Форма ждёт согласования.'))
      : boss ? tr('Проверьте и согласуйте. Получатели увидят форму после согласования.') : tr('Форма ждёт согласования. Выполнять её пока нельзя.')
      : r.status === 'done'
        ? author || boss ? tr('Работа отмечена выполненной. Проверьте на месте и закройте форму.') : tr('Работа выполнена, автор проверяет.')
        : (r.status === 'issued' || r.status === 'in_progress') && track && executor
          ? tr('Когда работа будет сделана, нажмите «Выполнено».')
          : null

  return (
    <div className="flex flex-col gap-4">
      <Back code={code} />
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="ident font-medium">{r.key}</span>
          <span className="text-muted-foreground">{trData(r.template_name)}</span>
          <span className={cn('rounded-full border px-2 py-0.5 text-xs', status.className)}>{status.label}</span>
          {r.schema.private && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title={tr('Её видят только автор, согласующие и получатели')}>
              <Lock className="size-3.5" aria-hidden /> {tr('Закрытая форма')}
            </span>
          )}
          {(r.priority === 'urgent' || r.priority === 'critical') && (
            <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', r.priority === 'critical' ? 'bg-destructive text-white dark:text-black' : 'bg-signal text-signal-foreground')}>{PRIORITY_LABELS[r.priority]}</span>
          )}
        </div>
        <h1 className="text-2xl font-semibold text-balance">{formTitle(r.title)}</h1>
        <p className="text-sm text-muted-foreground">
          {r.author?.full_name}, {dateTime.format(new Date(r.issued_at ?? r.created_at))}
        </p>
      </div>

      <section className="flex flex-col gap-3 rounded-lg border bg-card p-3 shadow-soft" aria-label={tr('Действия')}>
        {next && <p className="text-sm">{next}</p>}
        <div className="flex flex-wrap gap-2">
          {can('ack') && (
            <Button disabled={step.isPending} onClick={() => step.mutate('ack')}>
              <Check /> {tr('Ознакомлен')}
            </Button>
          )}
          {can('approve') && (
            <Button disabled={step.isPending} onClick={() => step.mutate('approve')}>
              <ShieldCheck /> {track ? tr('Согласовать и выдать') : tr('Согласовать')}
            </Button>
          )}
          {can('return') && (
            <Button variant="outline" disabled={step.isPending} onClick={() => (boss && !author ? setDialog('return') : step.mutate('return'))}>
              <Undo2 /> {boss && !author ? tr('Вернуть автору') : tr('Вернуть в черновик')}
            </Button>
          )}
          {can('start') && (
            <Button variant="outline" disabled={step.isPending} onClick={() => step.mutate('start')}>
              <Play /> {tr('Начать работу')}
            </Button>
          )}
          {can('done') && (
            <Button variant={can('ack') || !executor ? 'outline' : 'default'} disabled={step.isPending} onClick={() => setDialog('done')}>
              <Check /> {tr('Выполнено')}
            </Button>
          )}
          {can('close') && (
            <Button disabled={step.isPending} onClick={() => setDialog('close')}>
              <ShieldCheck /> {tr('Проверено, закрыть')}
            </Button>
          )}
          {can('reopen') && (
            <Button variant="outline" disabled={step.isPending} onClick={() => setDialog('reopen')}>
              <RotateCcw /> {tr('Вернуть в работу')}
            </Button>
          )}
          <Button variant="outline" disabled={!!printing} onClick={() => void pdf('pdf')}>
            {printing === 'pdf' ? <Loader2 className="animate-spin" /> : <Download />} PDF
          </Button>
          <Button variant="outline" disabled={!!printing} title={tr('Новое письмо, PDF уже прикреплён')} onClick={() => void pdf('letter')}>
            {printing === 'letter' ? <Loader2 className="animate-spin" /> : <Mail />} {tr('Написать письмо')}
          </Button>
          {can('cancel') && (
            <Button variant="ghost" className="sm:ml-auto" disabled={step.isPending} onClick={() => setDialog('cancel')}>
              <X /> {rejecting ? tr('Отказать') : tr('Отменить форму')}
            </Button>
          )}
        </div>
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <section className="rounded-lg border bg-card p-4 shadow-soft sm:p-5">
            <FormAnswers projectId={projectId} schema={r.schema} data={r.data} recordId={r.id} cancelled={r.status === 'cancelled'} />
            {shown.length > 0 && (
              <div className="mt-5 flex flex-col gap-2 border-t pt-4">
                <h3 className="text-sm font-semibold">{tr('Вложения')}</h3>
                <div className="flex flex-wrap gap-2">
                  {shown.map((f) => (
                    <AttachmentThumb key={f.file_id} file={f.file!} group={shown.map((x) => x.file!)} />
                  ))}
                </div>
              </div>
            )}
          </section>
          <ActivityFeed entity={{ type: 'form_record', id: r.id }} projectId={projectId} title={tr('Обсуждение')} />
        </div>

        <aside className="flex min-w-0 flex-col gap-4">
          {planned.length > 0 && (
            <section className="flex flex-col gap-2 rounded-lg border bg-card p-4 shadow-soft">
              <h2 className="text-sm font-semibold">{tr('Получат после согласования')}</h2>
              <ul className="flex flex-col gap-1 text-sm">
                {planned.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </section>
          )}
          {(r.recipients.length > 0 || r.orgs.length > 0) && (
            <section className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-soft">
              <h2 className="text-sm font-semibold">
                {tr('Получатели')}{' '}
                {r.recipients.length > 0 && <span className="font-normal text-muted-foreground">{tr('ознакомились {{a}} из {{b}}', { a: r.recipients.filter((x) => x.acked_at).length, b: r.recipients.length })}</span>}
              </h2>
              {[{ id: null as string | null, name: null as string | null }, ...r.orgs.map((o) => ({ id: o.organization_id as string | null, name: o.organization?.name ?? null }))].map((g) => {
                const list = r.recipients.filter((x) => x.organization_id === g.id)
                if (!g.id && list.length === 0) return null
                return (
                  <div key={g.id ?? 'own'} className="flex flex-col gap-1.5">
                    {g.name && (
                      <p className="flex items-center gap-1.5 text-sm font-medium">
                        <Building2 className="size-4 text-muted-foreground" aria-hidden /> {g.name}
                      </p>
                    )}
                    {g.id && list.length === 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{tr('В проекте нет людей этой организации. Передайте PDF сами.')}</p>}
                    <ul className="flex flex-col gap-1.5">
                      {list.map((x) => (
                        <li key={x.user_id} className="flex items-center gap-2 text-sm">
                          <UserAvatar name={x.user?.full_name ?? ''} path={x.user?.avatar_path ?? null} className="size-6 text-[10px]" />
                          <span className="min-w-0 flex-1">{x.user?.full_name}</span>
                          {x.acked_at ? (
                            <span className="flex shrink-0 items-center gap-1 text-xs text-green-700 dark:text-green-400" title={dateTime.format(new Date(x.acked_at))}>
                              <Check className="size-3.5" /> {tr('ознакомлен')}
                            </span>
                          ) : (
                            <span className="shrink-0 text-xs text-muted-foreground">{tr('не подтвердил')}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              })}
            </section>
          )}
          <section className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-soft">
            <h2 className="text-sm font-semibold">{tr('Ход')}</h2>
            <ol className="flex flex-col gap-3">
              {events.map((e) => (
                <li key={e.id} className="text-sm">
                  <p>{e.action === 'cancel' && r.rejected_at ? tr('Отказано') : (EVENT_TEXT[e.action] ?? e.action)}</p>
                  {e.note && <p className="whitespace-pre-wrap text-muted-foreground">{e.note}</p>}
                  <p className="text-xs text-muted-foreground">
                    {e.actor ? `${e.actor.full_name}, ` : ''}
                    {dateTime.format(new Date(e.created_at))}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>

      {d && dialog && (
        <Dialog open onOpenChange={(o) => !o && setDialog(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{d.title}</DialogTitle>
              <DialogDescription>{d.hint}</DialogDescription>
            </DialogHeader>
            {dialog === 'close' && (
              <div className="flex flex-col">
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
                  <input type="checkbox" className="size-4 shrink-0 accent-foreground" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
                  {tr('Выполнение проверено на месте')}
                </label>
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
                  <input type="checkbox" className="size-4 shrink-0 accent-foreground" checked={docsOk} onChange={(e) => setDocsOk(e.target.checked)} />
                  {tr('Чертежи и документы обновлены или это не нужно')}
                </label>
              </div>
            )}
            <label className="flex flex-col gap-1.5 text-sm">
              {d.label}
              <textarea rows={3} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} className="rounded-md border bg-background px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm" />
            </label>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setDialog(null)}>
                {tr('Назад')}
              </Button>
              <Button
                variant={dialog === 'cancel' ? 'destructive' : 'default'}
                disabled={step.isPending || (d.required && !note.trim()) || (dialog === 'close' && !(verified && docsOk))}
                onClick={() => step.mutate(dialog)}
              >
                {d.button}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
