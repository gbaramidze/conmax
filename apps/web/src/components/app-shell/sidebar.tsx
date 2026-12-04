import { useQuery } from '@tanstack/react-query'
import { Link, useParams, useRouterState } from '@tanstack/react-router'
import { Building2, ChevronDown, Contact, LayoutGrid, Lock, Mail, MessageCircle, ShieldCheck, ShoppingCart, Sun, UsersRound, type LucideIcon } from 'lucide-react'
import { useAuth } from '@/features/auth/auth-provider'
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BrandMark } from '@/components/app-shell/brand'
import { chatUnreadQuery } from '@/features/chat/api'
import { mailAccountQuery, mailUnreadQuery } from '@/features/mail/api'
import { myTenantPermissionsQuery } from '@/features/people/org-api'
import { BadgeCount } from '@/features/notifications/bell'
import { myPermissionsQuery, projectByCodeQuery, projectsQuery } from '@/features/projects/api'
import { NavLink } from '@/components/app-shell/nav-link'
import { visibleNav, type NavGroup } from '@/components/app-shell/project-nav'
import { ProjectCode, ProjectSwitcher } from '@/components/app-shell/project-switcher'
import { byRecent, useRecentProjects } from '@/components/app-shell/recent-projects'
import { moduleDef } from '@/features/projects/modules'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

// Строка раздела: 32 px, иконка приглушена и загорается при наведении; активный раздел — жёлтая полоска слева,
// мягкая жёлтая подложка и жёлтая иконка
const item =
  'group/item relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm text-sidebar-muted outline-none transition-colors duration-150 motion-reduce:transition-none ' +
  'hover:bg-white/[0.045] hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring ' +
  '[&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-muted [&>svg]:transition-colors hover:[&>svg]:text-sidebar-foreground ' +
  'data-[status=active]:bg-sidebar-primary/[0.11] data-[status=active]:font-medium data-[status=active]:text-sidebar-accent-foreground data-[status=active]:[&>svg]:text-sidebar-primary ' +
  "data-[status=active]:before:absolute data-[status=active]:before:inset-y-1.5 data-[status=active]:before:-left-px data-[status=active]:before:w-[3px] data-[status=active]:before:rounded-full data-[status=active]:before:bg-sidebar-primary data-[status=active]:before:content-['']"

// В узкой полосе — квадратная кнопка с иконкой, название — во всплывающей подсказке
const railItem = 'mx-auto size-10 justify-center gap-0 px-0 [&>svg]:size-[18px]'

/** Тонкий разделитель между группами разделов. */
const Gap = () => <li role="separator" aria-hidden className="mx-2 my-2 h-px bg-sidebar-border" />

/** Строка меню: иконка, название и, если нужно, счётчик непрочитанного. */
function Row({
  to,
  params,
  search,
  exact,
  icon: Icon,
  label,
  badge = 0,
  rail,
}: {
  to: string
  params?: Record<string, string>
  search?: Record<string, unknown>
  exact?: boolean
  icon: LucideIcon
  label: string
  badge?: number
  rail: boolean
}) {
  return (
    <li className="flex">
      <NavLink
        to={to}
        params={params}
        search={search}
        activeOptions={exact ? { exact: true } : undefined}
        title={rail ? label : undefined}
        className={cn(item, rail ? railItem : 'w-full')}
      >
        <Icon aria-hidden />
        <span className={rail ? 'sr-only' : 'min-w-0 flex-1 truncate'}>{label}</span>
        <BadgeCount
          value={badge}
          className={rail ? 'absolute -right-1 -top-1 min-w-4 px-1 text-[10px] leading-4 ring-2 ring-sidebar' : 'min-w-4 px-1 text-[11px] leading-4'}
        />
      </NavLink>
    </li>
  )
}

const COLLAPSED_KEY = 'sidebar-collapsed-modules'

function readCollapsed(): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]')
    return new Set(Array.isArray(v) ? v.map(String) : [])
  } catch {
    return new Set()
  }
}

/** Какие модули свёрнуты — общий выбор для всех проектов, помнится в этом браузере */
function useCollapsedModules() {
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]))
      } catch {
        // хранилище недоступно (приватное окно) — просто не запоминаем
      }
      return next
    })
  return { collapsed, toggle }
}

/** Заголовок группы: мелкая подпись, по нажатию сворачивает и разворачивает группу. */
function Section({
  id,
  icon: Icon,
  label,
  open,
  locked,
  onToggle,
  badge = 0,
  children,
}: {
  id: string
  icon?: LucideIcon
  label: string
  open: boolean
  /** группа с открытой страницей не сворачивается */
  locked?: boolean
  onToggle: () => void
  badge?: number
  children: ReactNode
}) {
  return (
    <li className="mt-3 flex flex-col first:mt-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => !locked && onToggle()}
        className={cn(
          'group/section flex h-6 w-full items-center gap-2 rounded-md px-2.5 text-left text-[11px] font-semibold tracking-wide text-sidebar-muted/75 outline-none transition-colors hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring',
          locked && 'cursor-default',
        )}
      >
        {Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {!open && <BadgeCount value={badge} className="min-w-4 px-1 text-[11px] leading-4" />}
        <ChevronDown
          className={cn(
            'size-3.5 shrink-0 transition-[transform,opacity] duration-150 motion-reduce:transition-none',
            !open && '-rotate-90',
            locked ? 'opacity-0' : 'opacity-0 group-hover/section:opacity-100 group-focus-visible/section:opacity-100',
            !open && !locked && 'opacity-100',
          )}
          aria-hidden
        />
      </button>
      {open && (
        <ul id={id} className="flex flex-col gap-px">
          {children}
        </ul>
      )}
    </li>
  )
}

/** Разделы открытого проекта: основа, модули (каждый можно свернуть), структура и настройки. */
function ProjectSections({ code, groups, rail }: { code: string; groups: NavGroup[]; rail: boolean }) {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const store = useCollapsedModules()
  const row = (it: NavGroup['items'][number]) => (
    <Row key={it.id} to={it.to} params={{ code }} search={it.search} icon={it.icon} label={t(it.label)} rail={rail} />
  )

  return (
    <>
      <Row to="/projects/$code" params={{ code }} exact icon={LayoutGrid} label={t('overview')} rail={rail} />
      {groups.map((g) => {
        if (!g.module || rail)
          return (
            <Fragment key={g.id}>
              {(g.id !== 'work' || rail) && <Gap />}
              {g.items.map(row)}
            </Fragment>
          )
        const m = moduleDef(g.module)
        const hasActive = g.items.some((it) => {
          const href = it.to.replace('$code', code)
          return pathname === href || pathname.startsWith(`${href}/`)
        })
        return (
          <Section
            key={g.id}
            id={`sidebar-module-${g.id}`}
            icon={m.icon}
            label={t(m.label)}
            open={hasActive || !store.collapsed.has(g.id)}
            locked={hasActive}
            onToggle={() => store.toggle(g.id)}
          >
            {g.items.map(row)}
          </Section>
        )
      })}
    </>
  )
}

/**
 * Боковая панель на десктопе (от 1024 px). Сверху — переключатель проекта, под ним «Мой день», чат и почта (всегда под
 * рукой), затем разделы открытого проекта одним плоским списком, внизу — разделы компании. Вне проекта вместо разделов —
 * недавние проекты. Свёрнутая (Ctrl + \) — узкая полоса с иконками и подсказками.
 */
export function Sidebar({ rail = false }: { rail?: boolean }) {
  const { t } = useTranslation()
  const { data: projects } = useQuery(projectsQuery)
  const { code } = useParams({ strict: false }) as { code?: string }
  const { isExternal } = useAuth()
  const recent = useRecentProjects(code)
  // модули — доступные этому человеку (закрытые для него модули не показываем)
  const { data: openProject } = useQuery({ ...projectByCodeQuery(code ?? ''), enabled: !!code })
  const { data: perms } = useQuery({ ...myPermissionsQuery(openProject?.id), enabled: !!openProject })
  const { data: chatUnread } = useQuery(chatUnreadQuery)
  const { data: tenantPerms } = useQuery(myTenantPermissionsQuery)
  const canMail = !!tenantPerms?.includes('mail.connect')
  const { data: mailAccount } = useQuery({ ...mailAccountQuery, enabled: canMail })
  const { data: mailUnread } = useQuery(mailUnreadQuery(canMail && !!mailAccount))

  // «Компания» сворачивается сама, когда открыт проект, и раскрывается вне проекта.
  // Вручную можно открыть или закрыть в любой момент — до следующего входа в проект или выхода из него.
  const inProject = !!code
  const [companyOpen, setCompanyOpen] = useState(!inProject)
  const [wasInProject, setWasInProject] = useState(inProject)
  if (wasInProject !== inProject) {
    setWasInProject(inProject)
    setCompanyOpen(!inProject)
  }

  const company = [
    { to: '/people', icon: Contact, label: t('people'), show: true },
    { to: '/staff', icon: UsersRound, label: t('staff'), show: !isExternal },
    { to: '/procurement', icon: ShoppingCart, label: t('procurement'), show: !isExternal },
    { to: '/roles', icon: ShieldCheck, label: t('roles'), show: !!tenantPerms?.includes('admin.roles') },
  ].filter((c) => c.show)
  const companyRows = company.map((c) => <Row key={c.to} to={c.to} search={{}} icon={c.icon} label={c.label} rail={rail} />)

  const RECENT_SHOWN = 6
  const projectList = byRecent(projects ?? [], recent)

  // открытый раздел всегда виден: после перехода список докручивается до него
  const navRef = useRef<HTMLElement>(null)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  useEffect(() => {
    const id = requestAnimationFrame(() => navRef.current?.querySelector('[data-status="active"]')?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(id)
  }, [pathname, rail, perms])

  return (
    <aside
      className={cn(
        'fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex print:!hidden',
        // едва заметный свет сверху: панель не выглядит плоской заливкой
        'bg-[radial-gradient(120%_40%_at_0%_0%,rgb(255_194_14/0.07),transparent_60%),linear-gradient(180deg,rgb(255_255_255/0.025),transparent_35%)]',
        rail ? 'w-16' : 'w-64',
      )}
    >
      <Link
        to="/projects"
        aria-label="CONMAX"
        className={cn(
          'mt-2 flex h-12 shrink-0 items-center rounded-lg outline-none transition-colors hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-sidebar-ring',
          rail ? 'mx-auto w-11 justify-center' : 'mx-2 gap-3 px-2.5',
        )}
      >
        <BrandMark className={rail ? 'h-7' : 'h-8'} />
        {!rail && (
          <span className="flex flex-col leading-none">
            <span className="text-base font-semibold tracking-tight text-white">CONMAX</span>
            <span className="mt-1 h-0.5 w-6 rounded-full bg-sidebar-primary" aria-hidden />
          </span>
        )}
      </Link>

      <div className={cn('shrink-0 pb-2 pt-2', rail ? 'px-2' : 'px-3')}>
        <ProjectSwitcher rail={rail} />
      </div>

      <nav
        ref={navRef}
        aria-label={t('mainNav')}
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden pb-4 [scrollbar-color:var(--sidebar-border)_transparent] [scrollbar-width:thin]',
          rail ? 'px-2' : 'px-3',
        )}
      >
        <ul className="flex flex-col gap-px">
          <Row to="/today" icon={Sun} label={t('myDay')} rail={rail} />
          <Row to="/chat" search={{}} icon={MessageCircle} label={t('chat')} badge={chatUnread ?? 0} rail={rail} />
          {canMail && <Row to="/mail" search={{}} icon={Mail} label={t('mail')} badge={mailUnread ?? 0} rail={rail} />}
          <Row to="/personal" search={{}} icon={Lock} label={t('personal')} rail={rail} />
          <Gap />

          {code ? (
            <ProjectSections code={code} groups={visibleNav(perms, openProject?.modules)} rail={rail} />
          ) : rail ? (
            <Row to="/projects" exact icon={Building2} label={t('projects')} rail />
          ) : (
            <li className="flex flex-col">
              <div className="flex h-7 items-center px-2.5 text-xs font-medium text-sidebar-muted">{recent.length ? tr('Недавние проекты') : t('projects')}</div>
              <ul className="flex flex-col gap-px">
                {projectList.slice(0, RECENT_SHOWN).map((p) => (
                  <li key={p.id} className="flex">
                    <Link to="/projects/$code" params={{ code: p.code }} className={cn(item, 'w-full')}>
                      <ProjectCode code={p.code} />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    </Link>
                  </li>
                ))}
                <li className="flex">
                  <Link to="/projects" activeOptions={{ exact: true }} className={cn(item, 'w-full')}>
                    <Building2 aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{tr('Все проекты')}</span>
                    {projectList.length > RECENT_SHOWN && <span className="text-xs tabular-nums text-sidebar-muted">{projectList.length}</span>}
                  </Link>
                </li>
              </ul>
            </li>
          )}

          {company.length > 0 &&
            (rail ? (
              <>
                <Gap />
                {companyRows}
              </>
            ) : (
              <>
                <Gap />
                <Section id="sidebar-company" label={tr('Компания')} open={companyOpen} onToggle={() => setCompanyOpen((v) => !v)}>
                  {companyRows}
                </Section>
              </>
            ))}
        </ul>
      </nav>
    </aside>
  )
}
