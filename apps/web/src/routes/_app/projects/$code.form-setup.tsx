import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link, notFound } from '@tanstack/react-router'
import { Archive, ArchiveRestore, ArrowLeft, Copy, MoreHorizontal, Pencil, Plus, Trash2, TreePalm } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { PageSkeleton } from '@/components/page-skeleton'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { deleteTemplate, formError, formTemplatesQuery, saveTemplate, type FormTemplate } from '@/features/forms/api'
import { FormBuilder, type TemplateDraft } from '@/features/forms/builder'
import { FloorDuties } from '@/features/forms/duties'
import { emptySchema, leaveSample, siteInstructionSample } from '@/features/forms/schema'
import { myPermissionsQuery, projectByCodeQuery, projectRolesQuery } from '@/features/projects/api'
import { tr, trData } from '@/lib/tr'
import { cn } from '@/lib/utils'

// Настройка форм: список форм, конструктор (?edit=new|sample|leave|copy:ID|ID) и «кто за какие этажи отвечает» (?tab=floors).
export const Route = createFileRoute('/_app/projects/$code/form-setup')({
  validateSearch: z.object({ edit: z.string().optional().catch(undefined), tab: z.enum(['forms', 'floors']).optional().catch(undefined) }),
  loader: async ({ context: { queryClient }, params }) => {
    const project = await queryClient.ensureQueryData(projectByCodeQuery(params.code))
    if (!project) throw notFound()
    await Promise.all([queryClient.ensureQueryData(myPermissionsQuery(project.id)), queryClient.ensureQueryData(formTemplatesQuery(project.id)), queryClient.ensureQueryData(projectRolesQuery)])
  },
  pendingComponent: () => <PageSkeleton variant="list" label={tr('Загружаем формы…')} />,
  component: SetupPage,
})

/** Свободная приставка: SI → SI2, если SI уже занята. */
function freePrefix(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base
  for (let n = 2; ; n++) if (!taken.includes(`${base.slice(0, 6)}${n}`)) return `${base.slice(0, 6)}${n}`
}

function SetupPage() {
  const { code } = Route.useParams()
  const { edit, tab = 'forms' } = Route.useSearch()
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const { data: project } = useSuspenseQuery(projectByCodeQuery(code))
  const p = project!
  const { data: perms } = useSuspenseQuery(myPermissionsQuery(p.id))
  const { data: templates } = useSuspenseQuery(formTemplatesQuery(p.id))
  const { data: roles } = useSuspenseQuery(projectRolesQuery)
  const [removing, setRemoving] = useState<FormTemplate | null>(null)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['forms', p.id] })
  const status = useMutation({
    mutationFn: ({ t, to }: { t: FormTemplate; to: FormTemplate['status'] }) => saveTemplate(p.id, { ...t, status: to }),
    onSuccess: refresh,
    onError: (e) => toast.error(formError(e)),
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteTemplate(id),
    onSuccess: () => {
      setRemoving(null)
      return refresh()
    },
    onError: (e) => {
      setRemoving(null)
      toast.error(formError(e))
    },
  })

  if (!perms.includes('form.manage')) {
    return (
      <div className="rounded-lg border bg-card p-6 text-sm">
        {tr('Настраивать формы может руководитель проекта.')}{' '}
        <Link to="/projects/$code/forms" params={{ code }} className="font-medium underline underline-offset-4">
          {tr('К списку форм')}
        </Link>
      </div>
    )
  }

  const draft = (): TemplateDraft | null => {
    if (!edit) return null
    const taken = templates.map((t) => t.prefix)
    if (edit === 'new') return { id: null, name: '', description: '', prefix: '', schema: emptySchema(), status: 'draft' }
    if (edit === 'sample' || edit === 'leave') {
      const s = edit === 'leave' ? leaveSample(roles) : siteInstructionSample(roles)
      return { ...s, id: null, prefix: freePrefix(s.prefix, taken), status: 'draft' }
    }
    const copy = edit.startsWith('copy:')
    const t = templates.find((x) => x.id === (copy ? edit.slice(5) : edit))
    if (!t) return null
    return copy ? { id: null, name: tr('{{name}} — копия', { name: trData(t.name) }), description: t.description, prefix: freePrefix(t.prefix, taken), schema: t.schema, status: 'draft' } : t
  }
  const initial = draft()
  if (initial) return <FormBuilder key={edit} projectId={p.id} initial={initial} onClose={() => navigate({ search: {} })} />

  return (
    <div className="flex flex-col gap-4">
      <Link to="/projects/$code/forms" params={{ code }} className="inline-flex min-h-9 items-center gap-1.5 self-start rounded text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <ArrowLeft className="size-4" /> {tr('Формы')}
      </Link>
      <h1 className="text-2xl font-semibold">{tr('Настройка форм')}</h1>
      <div role="tablist" className="flex gap-1 self-start rounded-md border bg-background p-0.5">
        {(
          [
            ['forms', tr('Формы')],
            ['floors', tr('Кто за какие этажи отвечает')],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => navigate({ search: { tab: key === 'forms' ? undefined : key }, replace: true })}
            className={cn('min-h-10 rounded px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8', tab === key ? 'bg-muted font-medium' : 'text-muted-foreground hover:text-foreground')}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'floors' ? (
        <FloorDuties projectId={p.id} />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link to="/projects/$code/form-setup" params={{ code }} search={{ edit: 'new' }}>
                <Plus /> {tr('Собрать форму')}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/projects/$code/form-setup" params={{ code }} search={{ edit: 'sample' }}>
                <Copy /> {tr('Начать с образца Site Instruction')}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/projects/$code/form-setup" params={{ code }} search={{ edit: 'leave' }}>
                <TreePalm /> {tr('Заявление на отпуск')}
              </Link>
            </Button>
          </div>
          {templates.length === 0 ? (
            <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">{tr('Форм пока нет. Начните с образца: его можно поправить под себя.')}</p>
          ) : (
            <ul className="divide-y rounded-lg border bg-card shadow-soft">
              {templates.map((t) => (
                <li key={t.id} className="flex items-center gap-2 p-3">
                  <span className="ident w-16 shrink-0 text-sm text-muted-foreground">{t.prefix}</span>
                  <Link to="/projects/$code/form-setup" params={{ code }} search={{ edit: t.id }} className="min-w-0 flex-1 rounded outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="block font-medium">{trData(t.name)}</span>
                    {t.description && <span className="block text-sm text-muted-foreground">{trData(t.description)}</span>}
                  </Link>
                  <span className={cn('shrink-0 rounded-full border px-2 py-0.5 text-xs', t.status === 'active' ? 'border-green-600/40 bg-green-600/10 text-green-800 dark:text-green-300' : 'bg-muted text-muted-foreground')}>
                    {t.status === 'active' ? tr('Можно заполнять') : t.status === 'draft' ? tr('Черновик') : tr('В архиве')}
                  </span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={tr('Действия: {{name}}', { name: trData(t.name) })}>
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => navigate({ search: { edit: t.id } })}>
                        <Pencil /> {tr('Изменить')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => navigate({ search: { edit: `copy:${t.id}` } })}>
                        <Copy /> {tr('Сделать копию')}
                      </DropdownMenuItem>
                      {t.status === 'archived' ? (
                        <DropdownMenuItem onSelect={() => status.mutate({ t, to: 'active' })}>
                          <ArchiveRestore /> {tr('Вернуть из архива')}
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem onSelect={() => status.mutate({ t, to: 'archived' })}>
                          <Archive /> {tr('Убрать в архив')}
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(t)}>
                        <Trash2 /> {tr('Удалить')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          )}
          <p className="text-sm text-muted-foreground">{tr('Изменения формы действуют для новых заполнений. Уже отправленные остаются такими, какими были.')}</p>
        </>
      )}

      {removing && (
        <Dialog open onOpenChange={(o) => !o && setRemoving(null)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>{tr('Удалить форму «{{name}}»?', { name: trData(removing.name) })}</DialogTitle>
              <DialogDescription>{tr('Вернуть её будет нельзя. Если по форме уже есть записи, её можно только убрать в архив.')}</DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setRemoving(null)}>
                {tr('Отмена')}
              </Button>
              <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(removing.id)}>
                {tr('Удалить')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
