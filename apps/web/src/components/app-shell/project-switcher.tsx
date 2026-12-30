import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useRouterState } from '@tanstack/react-router'
import { Building2, Check, ChevronsUpDown, Search } from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'
import { BrandMark } from '@/components/app-shell/brand'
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
        active ? 'bg-signal text-signal-foreground' : 'bg-muted-foreground/15 text-current',
        className,
      )}
    >
      {code}
    </span>
  )
}

/**
 * Переход в другой проект с сохранением раздела: были в задачах — попадёте в задачи другого проекта, если в том проекте
 * включён модуль раздела; иначе — на обзор проекта.
 */
export function useGoToProject() {
  const { data: projects } = useQuery(projectsQuery)
  const { code: openCode } = useParams({ strict: false }) as { code?: string }
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const navigate = useNavigate()
  return (code: string) => {
    if (code === openCode) return
    const target = (projects ?? []).find((p) => p.code === code)
    const section = sectionOfPath(pathname)
    if (section && (!section.module || target?.modules?.includes(section.module)))
      void navigate({ to: section.item.to, params: { code }, search: section.item.search } as never)
    else void navigate({ to: '/projects/$code', params: { code } })
  }
}

/**
 * Список проектов с поиском, недавние — первыми. Стрелки и Enter — выбор с клавиатуры.
 * `touch` — крупные строки для телефона; там поле поиска не получает фокус само, чтобы не выезжала клавиатура.
 */
export function ProjectPicker({ current, onPick, touch = false }: { current: string | undefined; onPick: (code: string) => void; touch?: boolean }) {
  const { data: projects } = useQuery(projectsQuery)
  const { code: openCode } = useParams({ strict: false }) as { code?: string }
  const recent = useRecentProjects(openCode)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  const q = query.trim().toLowerCase()
  const list = useMemo(() => {
    const all = byRecent(projects ?? [], recent)
    return q ? all.filter((p) => `${p.code} ${p.name} ${p.address ?? ''}`.toLowerCase().includes(q)) : all
  }, [projects, recent, q])
  // без поиска недавние идут отдельной группой
  const recentCount = q ? 0 : list.filter((p) => recent.includes(p.code)).length

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => Math.max(0, Math.min(i + 1, list.length - 1)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && list[active]) {
      e.preventDefault()
      onPick(list[active].code)
    }
  }

  return (
    <>
      <div className={cn('flex shrink-0 items-center gap-2', touch ? 'mx-4 rounded-lg bg-muted px-3' : 'border-b px-3')}>
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          autoFocus={!touch}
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
          className={cn('h-11 min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground', touch ? 'text-base' : 'text-sm')}
        />
      </div>
      <ul
        id="project-switcher-list"
        role="listbox"
        aria-label={tr('Проекты')}
        className={cn('overflow-y-auto', touch ? 'min-h-0 flex-1 px-2.5 py-2' : 'max-h-[22rem] p-1.5')}
      >
        {list.length === 0 && <li className="px-2.5 py-6 text-center text-sm text-muted-foreground">{tr('Проекты не найдены')}</li>}
        {list.map((p, i) => (
          <Fragment key={p.id}>
            {recentCount > 0 && i === 0 && (
              <li role="presentation" className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">
                {tr('Недавние')}
              </li>
            )}
            {recentCount > 0 && i === recentCount && i < list.length && (
              <li role="presentation" className="mt-1 border-t px-2.5 pb-1 pt-2 text-xs font-medium text-muted-foreground">
                {tr('Остальные')}
              </li>
            )}
            <li
              id={`project-option-${p.code}`}
              role="option"
              aria-selected={i === active}
              onMouseMove={() => setActive(i)}
              onClick={() => onPick(p.code)}
              className={cn('flex cursor-pointer items-center gap-2.5 rounded-md px-2.5', touch ? 'min-h-14 py-2 text-base active:bg-muted' : 'py-2 text-sm', !touch && i === active && 'bg-muted')}
            >
              <ProjectCode code={p.code} active={p.code === current} className="min-w-10" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{p.name}</span>
                {p.address && <span className="block truncate text-xs text-muted-foreground">{p.address}</span>}
              </span>
              {p.code === current && <Check className="size-4 shrink-0 text-foreground" aria-label={tr('Открыт')} />}
            </li>
          </Fragment>
        ))}
      </ul>
    </>
  )
}

/** Переключатель проекта вверху боковой панели: открытый проект и список всех проектов с поиском. Вне проекта — знак CONMAX. */
export function ProjectSwitcher({ rail = false }: { rail?: boolean }) {
  const { data: projects } = useQuery(projectsQuery)
  const { code } = useParams({ strict: false }) as { code?: string }
  const [open, setOpen] = useState(false)
  const goTo = useGoToProject()
  const current = (projects ?? []).find((p) => p.code === code)
  const label = current ? `${current.code} · ${current.name}` : tr('Выберите проект')

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={rail ? `${tr('Сменить проект')}: ${label}` : undefined}
          aria-label={`${tr('Сменить проект')}: ${label}`}
          className={cn(
            'flex items-center rounded-lg bg-sidebar-accent text-left outline-none transition-colors hover:bg-white/[0.1] focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[state=open]:bg-white/[0.1] motion-reduce:transition-none',
            rail ? 'mx-auto size-11 justify-center' : 'min-h-14 w-full gap-2.5 px-3 py-2',
          )}
        >
          {current ? <ProjectCode code={current.code} active className={rail ? 'min-w-0 px-1 text-[10px]' : 'h-6 px-2 text-xs'} /> : <BrandMark className="h-8" />}
          {!rail && (
            <>
              {current ? (
                // длинное название занимает две строки, а не обрывается на середине
                <span className="line-clamp-2 min-w-0 flex-1 text-[15px] font-semibold leading-tight text-sidebar-accent-foreground">{current.name}</span>
              ) : (
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="text-[15px] font-semibold text-sidebar-accent-foreground">CONMAX</span>
                  <span className="truncate text-xs text-sidebar-muted">{tr('Выберите проект')}</span>
                </span>
              )}
              <ChevronsUpDown className="size-4 shrink-0 text-sidebar-muted" aria-hidden />
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent side={rail ? 'right' : 'bottom'} align="start" sideOffset={rail ? 10 : 6} className="flex w-80 flex-col gap-0 p-0">
        <ProjectPicker
          current={code}
          onPick={(c) => {
            setOpen(false)
            goTo(c)
          }}
        />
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
