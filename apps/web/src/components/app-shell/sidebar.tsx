import { useQuery } from '@tanstack/react-query'
import { Link, useParams, useRouterState } from '@tanstack/react-router'
import { Building2, ChevronRight, Pin, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink } from '@/components/app-shell/nav-link'
import { isEntryActive, useGeneralNav, useProjectNav, type NavEntry, type NavEntryGroup } from '@/components/app-shell/nav-model'
import { useNavPins } from '@/components/app-shell/nav-pins'
import { ProjectCode, ProjectSwitcher } from '@/components/app-shell/project-switcher'
import { byRecent, useRecentProjects } from '@/components/app-shell/recent-projects'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { BadgeCount } from '@/features/notifications/bell'
import { projectsQuery } from '@/features/projects/api'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

const focusRing = 'outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring'
// Строка меню: 34 px; открытый раздел — сплошная жёлтая плашка, её видно боковым зрением
const row =
  'flex h-[2.125rem] w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-sidebar-foreground/85 transition-colors duration-150 motion-reduce:transition-none ' +
  'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [&>svg]:size-[18px] [&>svg]:shrink-0 [&>svg]:text-sidebar-muted hover:[&>svg]:text-sidebar-foreground ' +
  focusRing
const rowActive =
  'bg-sidebar-primary font-semibold text-sidebar-primary-foreground hover:bg-sidebar-primary hover:text-sidebar-primary-foreground [&>svg]:text-sidebar-primary-foreground hover:[&>svg]:text-sidebar-primary-foreground'
const railButton = `relative mx-auto flex size-10 items-center justify-center rounded-lg text-sidebar-muted transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground motion-reduce:transition-none [&>svg]:size-[19px] ${focusRing}`

/** Тонкий разделитель между частями меню. */
const Gap = () => <li role="separator" aria-hidden className="mx-2 my-2 h-px bg-sidebar-border" />

const Caption = ({ children }: { children: ReactNode }) => <h2 className="px-2.5 pb-1 pt-3 text-xs font-medium text-sidebar-muted">{children}</h2>

/** Булавка у раздела: закрепить сверху или открепить. На компьютере видна при наведении и с клавиатуры, у закреплённых в группах — всегда. */
function PinButton({ entry, pinned, quiet, onToggle }: { entry: NavEntry; pinned: boolean; quiet?: boolean; onToggle: (id: string) => void }) {
  const label = pinned ? tr('Открепить «{{name}}»', { name: entry.label }) : tr('Закрепить «{{name}}»', { name: entry.label })
  return (
    <button
      type="button"
      onClick={() => onToggle(entry.id)}
      aria-label={label}
      title={label}
      className={cn(
        'absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-sidebar-muted transition-opacity hover:text-sidebar-foreground motion-reduce:transition-none',
        focusRing,
        pinned && !quiet ? 'text-sidebar-primary hover:text-sidebar-primary' : 'opacity-0 focus-visible:opacity-100 group-hover/row:opacity-100',
      )}
    >
      <Pin className={cn('size-3.5', pinned && 'fill-current')} aria-hidden />
    </button>
  )
}

/** Строка раздела: ссылка и, если раздел можно закрепить, булавка. */
function Row({ entry, active, pin }: { entry: NavEntry; active: boolean; pin?: { pinned: boolean; quiet?: boolean; onToggle: (id: string) => void } }) {
  return (
    <li className="group/row relative flex" data-active={active || undefined}>
      <NavLink to={entry.to} params={entry.params} search={entry.search} className={cn(row, active && rowActive, pin && 'pr-9')}>
        <entry.icon aria-hidden />
        <span className="min-w-0 flex-1 truncate" title={entry.label}>
          {entry.label}
        </span>
        <BadgeCount value={entry.badge ?? 0} className="min-w-4 px-1 text-[11px] leading-4" />
      </NavLink>
      {/* на жёлтой плашке булавка — графитовая, иначе её не видно */}
      {pin && <span className={cn('contents', active && '[&>button]:!text-sidebar-primary-foreground')}><PinButton entry={entry} {...pin} /></span>}
    </li>
  )
}

/** Группа разделов: заголовок раскрывает её и сворачивает. `current` — внутри открытая страница, а группа свёрнута. */
function Group({ id, icon: Icon, label, open, current, onToggle, children }: { id: string; icon: LucideIcon; label: string; open: boolean; current?: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <li className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className={cn(row, (open || current) && 'font-medium text-sidebar-accent-foreground', current && '[&>svg:first-child]:text-sidebar-primary hover:[&>svg:first-child]:text-sidebar-primary')}
      >
        <Icon aria-hidden />
        <span className="min-w-0 flex-1 truncate" title={label}>
          {label}
        </span>
        <ChevronRight className={cn('!size-4 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />
      </button>
      {open && (
        <ul id={id} className="mb-1 ml-[1.15rem] flex flex-col gap-px border-l border-sidebar-border pl-2 pt-px">
          {children}
        </ul>
      )}
    </li>
  )
}

/** Значок в узкой полосе: ссылка с подсказкой. */
function RailLink({ entry, active }: { entry: NavEntry; active: boolean }) {
  return (
    <li className="flex">
      <NavLink to={entry.to} params={entry.params} search={entry.search} title={entry.label} className={cn(railButton, active && 'bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary hover:text-sidebar-primary-foreground')}>
        <entry.icon aria-hidden />
        <span className="sr-only">{entry.label}</span>
        <BadgeCount value={entry.badge ?? 0} className="absolute -right-1 -top-1 min-w-4 px-1 text-[10px] leading-4 ring-2 ring-sidebar" />
      </NavLink>
    </li>
  )
}

/** Значок группы в узкой полосе: рядом открывается список её разделов с названиями. */
function RailGroup({ icon: Icon, label, items, isActive }: { icon: LucideIcon; label: string; items: NavEntry[]; isActive: (e: NavEntry) => boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="flex">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" title={label} aria-label={label} className={cn(railButton, 'data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-foreground', items.some(isActive) && 'text-sidebar-primary hover:text-sidebar-primary data-[state=open]:text-sidebar-primary')}>
            <Icon aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent side="right" align="start" sideOffset={10} className="w-60 p-1.5">
          <p className="px-2.5 pb-1.5 pt-1 text-xs font-medium text-muted-foreground">{label}</p>
          <ul className="flex flex-col gap-px">
            {items.map((e) => (
              <li key={e.id}>
                <NavLink
                  to={e.to}
                  params={e.params}
                  search={e.search}
                  onClick={() => setOpen(false)}
                  className={cn('flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring', isActive(e) && 'bg-signal/25 font-medium')}
                >
                  <e.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{e.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    </li>
  )
}

/**
 * Боковая панель на компьютере (от 1024 px). Сверху — переключатель проекта и личное (мой день, чат, почта), под ними
 * закреплённые человеком разделы, затем все разделы группами: раскрыта одна группа, поэтому панель почти не прокручивается.
 * Внизу — «Компания». Вне проекта вместо разделов — недавние проекты. Свёрнутая (Ctrl + \) — узкая полоса со значками.
 */
export function Sidebar({ rail = false }: { rail?: boolean }) {
  const { t } = useTranslation()
  const { code } = useParams({ strict: false }) as { code?: string }
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const { data: projects } = useQuery(projectsQuery)
  const recent = useRecentProjects(code)
  const { overview, groups, active, pinned: pinnedOf } = useProjectNav(code)
  const { personal, company } = useGeneralNav()
  const { pins, loading: pinsLoading, toggle } = useNavPins()
  const pinned = pinnedOf(pins)
  const isPinned = (id: string) => pinned.some((e) => e.id === id)

  // Раскрыта одна группа. Перешли в незакреплённый раздел — раскрывается его группа; закреплённый и так виден сверху
  const holder = active && !pinsLoading && !isPinned(active) ? (groups.find((g) => g.items.some((e) => e.id === active))?.id ?? null) : null
  const [openGroup, setOpenGroup] = useState<string | null>(holder)
  const [seenHolder, setSeenHolder] = useState(holder)
  if (seenHolder !== holder) {
    setSeenHolder(holder)
    if (holder) setOpenGroup(holder)
  }

  // «Компания» раскрыта вне проекта и свёрнута в проекте; открытая вручную остаётся до входа в проект или выхода из него
  const inProject = !!code
  const [companyOpen, setCompanyOpen] = useState(!inProject)
  const [wasInProject, setWasInProject] = useState(inProject)
  if (wasInProject !== inProject) {
    setWasInProject(inProject)
    setCompanyOpen(!inProject)
  }

  const RECENT_SHOWN = 6
  const projectList = byRecent(projects ?? [], recent)

  // открытый раздел всегда виден: после перехода список докручивается до него
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const id = requestAnimationFrame(() => navRef.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(id)
  }, [pathname, rail, holder])

  const generalActive = (e: NavEntry) => isEntryActive(e, pathname)
  const groupHasActive = (g: NavEntryGroup) => !!active && !isPinned(active) && g.items.some((e) => e.id === active)

  return (
    <aside
      className={cn(
        'fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex print:!hidden',
        rail ? 'w-16' : 'w-[17rem]',
      )}
    >
      <div className={cn('shrink-0 pt-3', rail ? 'px-2' : 'px-3')}>
        <ProjectSwitcher rail={rail} />
        {/* четыре иконки не прокручиваются вместе с разделами: они видны всегда */}
        {!rail && (
          <nav aria-label={t('personal')} className="pt-2">
            {/* одна строка только из значков: «Мой день», «Моё», «Чат», «Почта»; название — в подсказке при наведении */}
            <ul className="grid auto-cols-fr grid-flow-col gap-1.5">
              {personal.map((e) => (
                <li key={e.id} className="flex min-w-0">
                  <NavLink
                    to={e.to}
                    search={e.search}
                    title={e.label}
                    className={cn(
                      'flex h-10 w-full min-w-0 items-center justify-center rounded-lg bg-white/[0.04] text-sidebar-foreground/90 transition-colors hover:bg-white/[0.09] hover:text-sidebar-accent-foreground motion-reduce:transition-none',
                      focusRing,
                      generalActive(e) && 'bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary hover:text-sidebar-primary-foreground',
                    )}
                  >
                    <span className="relative">
                      <e.icon className="size-5" aria-hidden />
                      <BadgeCount value={e.badge ?? 0} className="absolute -top-2 left-3 min-w-4 px-1 text-[11px] leading-4 ring-2 ring-sidebar" />
                    </span>
                    <span className="sr-only">{e.label}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>

      <nav
        ref={navRef}
        aria-label={t('mainNav')}
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden pb-3 pt-2 [scrollbar-color:var(--sidebar-border)_transparent] [scrollbar-width:thin]',
          rail ? 'px-2' : 'px-3',
        )}
      >
        {rail ? (
          <ul className="flex flex-1 flex-col gap-1">
            {personal.map((e) => (
              <RailLink key={e.id} entry={e} active={generalActive(e)} />
            ))}
            <Gap />
            {overview && <RailLink entry={overview} active={active === 'overview'} />}
            {pinned.map((e) => (
              <RailLink key={e.id} entry={e} active={active === e.id} />
            ))}
            {overview && <Gap />}
            {groups.map((g) => (
              <RailGroup key={g.id} icon={g.icon} label={g.label} items={g.items} isActive={(e) => groupHasActive(g) && e.id === active} />
            ))}
            {groups.length > 0 && <Gap />}
            <RailGroup icon={Building2} label={tr('Компания')} items={company} isActive={generalActive} />
          </ul>
        ) : (
          <>
            {overview ? (
              <>
                <Caption>{tr('Закреплённые')}</Caption>
                <ul className="flex flex-col gap-px">
                  <Row entry={overview} active={active === 'overview'} />
                  {pinned.map((e) => (
                    <Row key={e.id} entry={e} active={active === e.id} pin={{ pinned: true, quiet: true, onToggle: toggle }} />
                  ))}
                </ul>
                {!pinsLoading && pins.length === 0 && <p className="px-2.5 pt-1.5 text-xs leading-snug text-sidebar-muted">{tr('Нажмите булавку у раздела, и он появится здесь.')}</p>}

                {groups.length > 0 && <Caption>{tr('Все разделы')}</Caption>}
                <ul className="flex flex-col gap-px">
                  {groups.map((g) => (
                    <Group
                      key={g.id}
                      id={`sidebar-group-${g.id}`}
                      icon={g.icon}
                      label={g.label}
                      open={openGroup === g.id}
                      current={openGroup !== g.id && groupHasActive(g)}
                      onToggle={() => setOpenGroup((v) => (v === g.id ? null : g.id))}
                    >
                      {g.items.map((e) => (
                        // закреплённый открытый раздел уже подсвечен сверху — второй плашки не нужно
                        <Row key={e.id} entry={e} active={active === e.id && !isPinned(e.id)} pin={{ pinned: isPinned(e.id), onToggle: toggle }} />
                      ))}
                    </Group>
                  ))}
                </ul>
              </>
            ) : (
              <>
                <Caption>{recent.length ? tr('Недавние проекты') : t('projects')}</Caption>
                <ul className="flex flex-col gap-px">
                  {projectList.slice(0, RECENT_SHOWN).map((p) => (
                    <li key={p.id} className="flex">
                      <Link to="/projects/$code" params={{ code: p.code }} className={row}>
                        <ProjectCode code={p.code} />
                        <span className="min-w-0 flex-1 truncate" title={p.name}>
                          {p.name}
                        </span>
                      </Link>
                    </li>
                  ))}
                  <li className="flex" data-active={pathname === '/projects' || undefined}>
                    <Link to="/projects" className={cn(row, pathname === '/projects' && rowActive)}>
                      <Building2 aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{tr('Все проекты')}</span>
                      {projectList.length > RECENT_SHOWN && <span className="text-xs tabular-nums opacity-70">{projectList.length}</span>}
                    </Link>
                  </li>
                </ul>
              </>
            )}

            <ul className="mt-auto flex flex-col pt-1">
              <Gap />
              <Group id="sidebar-company" icon={Building2} label={tr('Компания')} open={companyOpen} current={!companyOpen && company.some(generalActive)} onToggle={() => setCompanyOpen((v) => !v)}>
                {company.map((e) => (
                  <Row key={e.id} entry={e} active={generalActive(e)} />
                ))}
              </Group>
            </ul>
          </>
        )}
      </nav>
    </aside>
  )
}
