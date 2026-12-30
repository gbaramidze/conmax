import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Camera, ChevronDown, Footprints, Play, SearchCheck, type LucideIcon } from 'lucide-react'
import { Suspense, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreateActions } from '@/components/app-shell/create-actions'
import { isStageOpen } from '@/components/app-shell/project-nav'
import { ProjectCode, ProjectPicker } from '@/components/app-shell/project-switcher'
import { byRecent, useRecentProjects } from '@/components/app-shell/recent-projects'
import { SheetHandle } from '@/components/app-shell/sheet-handle'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useAuth } from '@/features/auth/auth-provider'
import { inspectionsQuery } from '@/features/inspections/api'
import { NewInspectionDialog } from '@/features/inspections/new-dialog'
import { FieldNoteSheet } from '@/features/locations/field-note'
import { projectsQuery } from '@/features/projects/api'
import { tr } from '@/lib/tr'

function Action({ icon: Icon, title, hint, onClick }: { icon: LucideIcon; title: string; hint?: string; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-14 w-full items-center gap-3.5 rounded-lg px-2.5 py-2 text-left outline-none hover:bg-muted active:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted">
          <Icon className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base">{title}</span>
          {hint && <span className="block truncate text-sm text-muted-foreground">{hint}</span>}
        </span>
      </button>
    </li>
  )
}

/**
 * «+» в нижнем меню телефона: создать задачу, заметку с фото, инспекцию, обход, документ или совещание — что разрешено
 * человеку в проекте. Вне проекта создаёт в последнем открытом проекте; его можно сменить прямо здесь.
 */
export function CreateSheet({ code, open, onOpenChange }: { code: string | undefined; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { session } = useAuth()
  const { data: projects } = useQuery(projectsQuery)
  const recent = useRecentProjects(code)
  const [picked, setPicked] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const target = code ?? picked ?? byRecent(projects ?? [], recent)[0]?.code
  // права проекта запрашиваются с первого открытия шторки и остаются, пока она закрывается, — иначе список на миг сменился бы заглушками
  const [used, setUsed] = useState(open)
  if (open && !used) setUsed(true)
  const { actions, project, can, has, ready } = useCreateActions(used ? target : undefined)
  const [note, setNote] = useState<{ id: string; code: string } | null>(null)
  const [inspect, setInspect] = useState<{ id: string; code: string } | null>(null)
  // выбранное действие открывает своё окно: шторка не должна возвращать фокус на «+»
  const acted = useRef(false)

  const canInspect = can('inspection.conduct') && has('reporting')
  const { data: reports } = useQuery({ ...inspectionsQuery(project?.id ?? ''), enabled: used && canInspect && !!project })
  const draft = (reports ?? []).find((r) => r.status === 'draft' && r.created_by === session?.user.id)

  const change = (next: boolean) => {
    if (next) acted.current = false
    setPicking(false)
    onOpenChange(next)
  }
  const run = (fn: () => void) => () => {
    acted.current = true
    change(false)
    fn()
  }
  const common = (key: string) => {
    const a = actions.find((x) => x.key === key)
    return a && <Action key={key} icon={a.icon} title={a.label} onClick={run(a.go)} />
  }

  const rows = project && ready
    ? [
        common('task'),
        can('comment.create') && <Action key="note" icon={Camera} title={tr('Заметка с фото')} onClick={run(() => setNote({ id: project.id, code: project.code }))} />,
        canInspect && <Action key="inspect" icon={SearchCheck} title={tr('Новая инспекция')} onClick={run(() => setInspect({ id: project.id, code: project.code }))} />,
        canInspect && draft && (
          <Action
            key="draft"
            icon={Play}
            title={tr('Продолжить инспекцию')}
            hint={`${draft.key} · ${draft.title}`}
            onClick={run(() => void navigate({ to: '/projects/$code/inspection/$id', params: { code: project.code, id: draft.id } }))}
          />
        ),
        (can('walk.create') || can('walk.verify')) && has('reporting') && (
          <Action key="walk" icon={Footprints} title={t('walk')} onClick={run(() => void navigate({ to: '/projects/$code/walk', params: { code: project.code } }))} />
        ),
        common('doc'),
        // раздел совещаний открывается со второго этапа запуска — до этого и создавать их отсюда нельзя
        isStageOpen(2) && common('meeting'),
      ].filter(Boolean)
    : null

  return (
    <>
      <Sheet open={open} onOpenChange={change}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          onCloseAutoFocus={(e) => acted.current && e.preventDefault()}
          className="max-h-[88svh] gap-0 rounded-t-2xl p-0 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden"
        >
          <SheetHandle onClose={() => change(false)} />
          <SheetTitle className="px-5 pb-2 text-lg font-semibold">{t('create')}</SheetTitle>
          <SheetDescription className="sr-only">{tr('Выберите, что создать в проекте.')}</SheetDescription>
          {!code && project && (
            <button
              type="button"
              aria-expanded={picking}
              onClick={() => setPicking((v) => !v)}
              className="mx-4 mb-2 flex min-h-12 items-center gap-2.5 rounded-lg border px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ProjectCode code={project.code} active />
              <span className="min-w-0 flex-1 truncate text-base">{project.name}</span>
              <span className="text-sm text-muted-foreground">{tr('Сменить')}</span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          )}
          {picking ? (
            <ProjectPicker
              touch
              current={target}
              onPick={(c) => {
                setPicked(c)
                setPicking(false)
              }}
            />
          ) : (
            <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto px-3" aria-busy={rows === null}>
              {rows === null
                ? target && [0, 1, 2].map((i) => <li key={i} aria-hidden className="mx-2.5 my-1.5 h-11 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />)
                : rows}
              {(rows?.length === 0 || !target) && (
                <li className="px-2.5 py-6 text-center text-sm text-muted-foreground">
                  {target ? tr('В этом проекте ваша роль позволяет только просмотр.') : tr('У вас пока нет проектов.')}
                </li>
              )}
            </ul>
          )}
        </SheetContent>
      </Sheet>

      {note && (
        <Suspense fallback={null}>
          <FieldNoteSheet projectId={note.id} code={note.code} open onOpenChange={(v) => !v && setNote(null)} />
        </Suspense>
      )}
      {inspect && <NewInspectionDialog projectId={inspect.id} code={inspect.code} onClose={() => setInspect(null)} />}
    </>
  )
}
