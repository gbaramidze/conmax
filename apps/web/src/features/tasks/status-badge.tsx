import { ChevronDown, ChevronsUp, ChevronUp, Equal } from 'lucide-react'
import {
  CATEGORY_STYLES,
  DEFAULT_DISCIPLINE_STYLE,
  DISCIPLINE_STYLES,
  PRIORITY_LABELS,
  type Priority,
  type StatusCategory,
} from '@/features/tasks/api'

export const STATUS_DOT: Record<StatusCategory, string> = {
  backlog: 'bg-muted-foreground/60',
  todo: 'bg-slate-500',
  in_progress: 'bg-blue-500',
  blocked: 'bg-red-500',
  review: 'bg-amber-500',
  done: 'bg-green-500',
  cancelled: 'bg-muted-foreground/60',
}

/** Статус: точка цвета категории + название. Цвет не единственный носитель смысла — название всегда видно. */
export function StatusBadge({ name, category }: { name: string; category: StatusCategory }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium ${CATEGORY_STYLES[category]}`}
    >
      <span className={`size-1.5 rounded-full ${STATUS_DOT[category]}`} aria-hidden />
      {name}
    </span>
  )
}

const PRIORITY_ICON: Record<Priority, { Icon: typeof ChevronUp; cls: string }> = {
  critical: { Icon: ChevronsUp, cls: 'text-red-600 dark:text-red-400' },
  high: { Icon: ChevronUp, cls: 'text-orange-600 dark:text-orange-400' },
  normal: { Icon: Equal, cls: 'text-muted-foreground' },
  low: { Icon: ChevronDown, cls: 'text-muted-foreground' },
}

/** Приоритет: значок + слово (значок без подписи не показываем — правило «понятно новичку»). */
export function PriorityLabel({ priority }: { priority: Priority }) {
  const { Icon, cls } = PRIORITY_ICON[priority]
  const strong = priority === 'critical' || priority === 'high'
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <Icon className={`size-4 shrink-0 ${cls}`} aria-hidden />
      <span className={strong ? `font-medium ${cls}` : 'text-muted-foreground'}>{PRIORITY_LABELS[priority]}</span>
    </span>
  )
}

export function PriorityIcon({ priority, className = '' }: { priority: Priority; className?: string }) {
  const { Icon, cls } = PRIORITY_ICON[priority]
  return <Icon className={`size-4 shrink-0 ${cls} ${className}`} aria-hidden />
}

export function DisciplineBadge({ code, name, color }: { code: string; name: string; color: string | null }) {
  return (
    <span
      title={name}
      className={`ident inline-flex items-center whitespace-nowrap rounded px-1.5 py-0.5 font-medium ${
        (color && DISCIPLINE_STYLES[color]) || DEFAULT_DISCIPLINE_STYLE
      }`}
    >
      {code}
    </span>
  )
}
