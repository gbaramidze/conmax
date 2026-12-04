import { tr } from '@/lib/tr'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAuth } from '@/features/auth/auth-provider'
import { myPermissionsQuery } from '@/features/projects/api'
import { TRANSITION_ERROR_TEXT, TransitionError, transitionTask, workflowQuery, type StatusCategory, type TaskRow } from '@/features/tasks/api'
import { STATUS_DOT, StatusBadge } from '@/features/tasks/status-badge'
import { TransitionDialog } from '@/features/tasks/transition-dialog'
import { availableTransitions, type AvailableTransition } from '@/features/tasks/transitions'
import { cn } from '@/lib/utils'

/**
 * Статус задачи с меню переходов: «Взять в работу → В работе». Переходы, которым нужны причина
 * или комментарий, спрашивают их в диалоге. Без прав на переходы — просто бейдж.
 */
export function StatusMenu({
  task,
  projectId,
  variant = 'badge',
  quick = 0,
  className,
}: {
  task: TaskRow
  projectId: string
  /** badge — компактно в строке списка; button — крупная кнопка в карточке */
  variant?: 'badge' | 'button'
  /** Сколько переходов «вперёд» (в работу, на проверку, выполнено) показать отдельными кнопками рядом */
  quick?: number
  className?: string
}) {
  const { session } = useAuth()
  const uid = session!.user.id
  const queryClient = useQueryClient()
  const { data: workflow } = useSuspenseQuery(workflowQuery)
  const { data: permissions } = useSuspenseQuery(myPermissionsQuery(projectId))
  const [pending, setPending] = useState<AvailableTransition | null>(null)
  const [busy, setBusy] = useState(false)

  const transitions = availableTransitions(task, workflow, permissions, uid)
  const statusById = new Map(workflow.statuses.map((s) => [s.id, s]))
  const name = task.status?.name ?? '—'
  const category = task.status_category

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['tasks', projectId] }),
      queryClient.invalidateQueries({ queryKey: ['task', task.key] }),
      queryClient.invalidateQueries({ queryKey: ['activity'] }),
    ])
  }

  async function run(t: AvailableTransition) {
    if (t.requires_reason || t.requires_comment) return setPending(t)
    setBusy(true)
    try {
      await transitionTask({ taskId: task.id, toStatusId: t.to_status_id })
      await refresh()
      toast.success(tr('{{key}}: статус «{{status}}»', { key: task.key, status: statusById.get(t.to_status_id)?.name ?? '' }))
    } catch (e) {
      toast.error(TRANSITION_ERROR_TEXT[(e as TransitionError).code] ?? tr('Не удалось сменить статус.'))
    } finally {
      setBusy(false)
    }
  }

  const forward = quick
    ? transitions.filter((t) => ['in_progress', 'review', 'done'].includes(statusById.get(t.to_status_id)?.category ?? '')).slice(0, quick)
    : []

  const badge = task.status ? <StatusBadge name={name} category={category} /> : <span>—</span>
  if (transitions.length === 0) return variant === 'badge' ? badge : <span className={className}>{badge}</span>

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={busy}
          aria-label={tr('Статус: {{name}}. Сменить статус', { name })}
          className={cn(
            'relative z-10 inline-flex items-center gap-1 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60',
            variant === 'button'
              ? 'h-9 border bg-card pl-1 pr-2 hover:bg-muted'
              : 'hover:brightness-95 dark:hover:brightness-125',
            className,
          )}
        >
          {badge}
          <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-60">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{tr('Перевести задачу')}</DropdownMenuLabel>
          {transitions.map((t) => {
            const to = statusById.get(t.to_status_id)
            return (
              <DropdownMenuItem key={t.id} onSelect={() => void run(t)} className="flex items-center gap-2">
                <span className={`size-2 shrink-0 rounded-full ${STATUS_DOT[(to?.category ?? 'todo') as StatusCategory]}`} aria-hidden />
                <span className="flex-1">{t.name ?? to?.name}</span>
                {t.name && to && t.name !== to.name && <span className="text-xs text-muted-foreground">→ {to.name}</span>}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>

      {forward.map((t, i) => (
        <Button key={t.id} size="sm" variant={i === 0 ? 'default' : 'outline'} disabled={busy} onClick={() => void run(t)}>
          {t.name ?? statusById.get(t.to_status_id)?.name}
        </Button>
      ))}

      {pending && (
        <TransitionDialog
          name={pending.name ?? tr('Сменить статус')}
          requiresReason={pending.requires_reason}
          requiresComment={pending.requires_comment}
          onClose={() => setPending(null)}
          onConfirm={async (reasonCode, comment) => {
            await transitionTask({ taskId: task.id, toStatusId: pending.to_status_id, reasonCode, comment })
            await refresh()
            setPending(null)
          }}
        />
      )}
    </>
  )
}
