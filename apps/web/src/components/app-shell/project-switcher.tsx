import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useRouterState } from '@tanstack/react-router'
import { Building2, Check, ChevronsUpDown, Search } from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { byRecent, useRecentProjects } from '@/components/app-shell/recent-projects'
import { sectionOfPath } from '@/components/app-shell/project-nav'
import { projectsQuery } from '@/features/projects/api'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

/** Код проекта плашкой: жёлтая у открытого проекта, приглушённая у остальных. */
export function ProjectCode({ code, active, className }: { code: string; active?: boolean; className?: string }) {
  return (
    <span
      className={cn(
        'ident inline-flex h-5 min-w-9 shrink-0 items-center justify-center rounded-md px-1.5 text-[11px] font-semibold',
        active ? 'bg-sidebar-primary text-sidebar-primary-foreground' : 'bg-white/[0.07] text-sidebar-foreground/80',
        className,
      )}
    >
      {code}
    </span>
  )
}

/**
 * Переключатель проекта вверху боковой панели: открытый проект и список всех проектов с поиском, недавние — первыми.
 * Смена проекта оставляет в том же разделе (были в задачах — попадёте в задачи другого проекта), если в том проекте
 * включён модуль раздела; иначе — на обзор проекта.
 */
export function ProjectSwitcher({ rail = false }: { rail?: boolean }) {
  const { data: projects } = useQuery(projectsQuery)
  const { code } = useParams({ strict: false }) as { code?: string }
  const recent = useRecentProjects(code)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const current = (projects ?? []).find((p) => p.code === code)

  const q = query.trim().toLowerCase()
  const list = useMemo(() => {
    const all = byRecent(projects ?? [], recent)
    return q ? all.filter((p) => `${p.code} ${p.name} ${p.address ?? ''}`.toLowerCase().includes(q)) : all
  }, [projects, recent, q])
  // без поиска недавние идут отдельной группой
  const recentCount = q ? 0 : list.filter((p) => recent.includes(p.code)).length

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (next) {
      setQuery('')
      setActive(0)
    }
  }

  const go = (p: (typeof list)[number]) => {
    setOpen(false)
    if (p.code === code) return
    const section = sectionOfPath(pathname)
    if (section && (!section.module || p.modules?.includes(section.module)))
      void navigate({ to: section.item.to, params: { code: p.code }, search: section.item.search } as never)
    else void navigate({ to: '/projects/$code', params: { code: p.code } })
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.min(i + 1, list.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && list[active]) {
      e.preventDefault()
      go(list[active])
    }
  }

  const label = current ? `${current.code} · ${current.name}` : tr('Выберите проект')

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        {rail ? (
          <button
            type="button"
            title={`${tr('Сменить проект')}: ${label}`}
            aria-label={tr('Сменить проект')}
            className="mx-auto flex size-10 items-center justify-center rounded-lg bg-white/[0.04] text-sidebar-muted outline-none ring-1 ring-inset ring-white/[0.06] transition-colors hover:bg-white/[0.07] hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-white/[0.07]"
          >
            {current ? <ProjectCode code={current.code} active className="min-w-0 px-1 text-[10px]" /> : <Building2 className="size-[18px]" aria-hidden />}
          </button>
        ) : (
          <button
            type="button"
            aria-label={`${tr('Сменить проект')}: ${label}`}
            className="flex min-h-12 w-full items-center gap-2.5 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-left outline-none ring-1 ring-inset ring-white/[0.06] transition-colors hover:bg-white/[0.07] focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-white/[0.07]"
          >
            {current ? (
              <ProjectCode code={current.code} active />
            ) : (
              <span className="grid size-7 shrink-0 place-items-center rounded-md bg-white/[0.06] text-sidebar-muted">
                <Building2 className="size-4" aria-hidden />
              </span>
            )}
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="text-[11px] text-sidebar-muted">{current ? tr('Проект') : tr('Проекты')}</span>
              <span className="truncate text-sm font-medium text-sidebar-accent-foreground">{current ? current.name : tr('Выберите проект')}</span>
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-sidebar-muted" aria-hidden />
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent side={rail ? 'right' : 'bottom'} align="start" sideOffset={rail ? 10 : 6} className="flex w-80 flex-col gap-0 p-0">
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
            placeholder={tr('Найти проект…')}
            aria-label={tr('Найти проект…')}
            role="combobox"
            aria-expanded
            aria-controls="project-switcher-list"
            aria-activedescendant={list[active] ? `project-option-${list[active].code}` : undefined}
            className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <ul id="project-switcher-list" role="listbox" aria-label={tr('Проекты')} className="max-h-[22rem] overflow-y-auto p-1.5">
          {list.length === 0 && <li className="px-2.5 py-6 text-center text-sm text-muted-foreground">{tr('Проекты не найдены')}</li>}
          {list.map((p, i) => (
            <Fragment key={p.id}>
              {recentCount > 0 && i === 0 && <li className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-muted-foreground">{tr('Недавние')}</li>}
              {recentCount > 0 && i === recentCount && i < list.length && (
                <li className="mt-1 border-t px-2.5 pb-1 pt-2 text-[11px] font-medium text-muted-foreground">{tr('Остальные')}</li>
              )}
              <li
                id={`project-option-${p.code}`}
                role="option"
                aria-selected={i === active}
                onMouseMove={() => setActive(i)}
                onClick={() => go(p)}
                className={cn('flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm', i === active && 'bg-muted')}
              >
                <span
                  className={cn(
                    'ident inline-flex h-5 min-w-10 shrink-0 items-center justify-center rounded px-1.5 text-[11px] font-semibold',
                    p.code === code ? 'bg-signal text-signal-foreground' : 'bg-muted-foreground/10 text-foreground/80',
                  )}
                >
                  {p.code}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{p.name}</span>
                  {p.address && <span className="block truncate text-xs text-muted-foreground">{p.address}</span>}
                </span>
                {p.code === code && <Check className="size-4 shrink-0 text-foreground" aria-label={tr('Открыт')} />}
              </li>
            </Fragment>
          ))}
        </ul>
        <div className="border-t p-1.5">
          <Link
            to="/projects"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Building2 className="size-4" aria-hidden /> {tr('Все проекты')}
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  )
}
