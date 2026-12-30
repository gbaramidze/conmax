import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { Bell, Building2, Contact, LayoutGrid, Lock, Mail, MessageCircle, ShieldCheck, ShoppingCart, Sun, UsersRound, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { sectionOfPath, visibleNav, type NavGroup, type NavItem } from '@/components/app-shell/project-nav'
import { useAuth } from '@/features/auth/auth-provider'
import { chatUnreadQuery } from '@/features/chat/api'
import { mailAccountQuery, mailUnreadQuery } from '@/features/mail/api'
import { myTenantPermissionsQuery } from '@/features/people/org-api'
import { myPermissionsQuery, projectByCodeQuery } from '@/features/projects/api'

/** Пункт меню, готовый к показу: название уже переведено, адрес и параметры собраны. */
export interface NavEntry {
  id: string
  label: string
  icon: LucideIcon
  to: string
  params?: Record<string, string>
  search?: Record<string, unknown>
  /** активен только при точном адресе */
  exact?: boolean
  /** название группы — по нему раздел тоже находится поиском */
  group?: string
  badge?: number
}

export interface NavEntryGroup {
  id: string
  label: string
  icon: LucideIcon
  items: NavEntry[]
}

/** Открыта ли страница этого пункта (или вложенная в неё). */
export function isEntryActive(e: NavEntry, pathname: string): boolean {
  // карточка организации открывается из «Людей»
  if (e.id === 'people' && pathname.startsWith('/organizations')) return true
  return pathname === e.to || (!e.exact && pathname.startsWith(`${e.to}/`))
}

/**
 * Разделы проекта, доступные этому человеку: «Обзор», закрепляемые разделы группами и раздел, в котором он сейчас.
 * `active` — ключ раздела (страница задачи относится к «Задачам»), `overview` или null.
 */
export function useProjectNav(code: string | undefined) {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const { data: project } = useQuery({ ...projectByCodeQuery(code ?? ''), enabled: !!code })
  // права — после проекта: модули в нём уже без закрытых для этого человека
  const { data: perms } = useQuery({ ...myPermissionsQuery(project?.id), enabled: !!project })

  const entry = (it: NavItem, g: NavGroup): NavEntry => ({ id: it.id, label: t(it.label), icon: it.icon, to: it.to, params: { code: code! }, search: it.search, group: t(g.title) })
  const groups: NavEntryGroup[] = code
    ? visibleNav(perms, project?.modules).map((g) => ({ id: g.id, label: t(g.title), icon: g.icon, items: g.items.map((it) => entry(it, g)) }))
    : []
  const overview: NavEntry | null = code ? { id: 'overview', label: t('overview'), icon: LayoutGrid, to: '/projects/$code', params: { code }, exact: true } : null
  const byId = new Map(groups.flatMap((g) => g.items).map((e) => [e.id, e]))
  const inThisProject = !!code && (pathname === `/projects/${code}` || pathname.startsWith(`/projects/${code}/`))
  const active = !inThisProject ? null : pathname.replace(/\/$/, '') === `/projects/${code}` ? 'overview' : (sectionOfPath(pathname)?.item.id ?? null)

  return {
    project,
    perms,
    overview,
    groups,
    active,
    /** закреплённые разделы, которые есть в этом проекте, в порядке закрепления */
    pinned: (pins: readonly string[]) => pins.map((id) => byId.get(id)).filter((e): e is NavEntry => !!e),
  }
}

/** Общие страницы: личные (всегда под рукой) и страницы компании — по правам. */
export function useGeneralNav() {
  const { t } = useTranslation()
  const { isExternal } = useAuth()
  const { data: chatUnread } = useQuery(chatUnreadQuery)
  const { data: tenantPerms } = useQuery(myTenantPermissionsQuery)
  const canMail = !!tenantPerms?.includes('mail.connect')
  const { data: mailAccount } = useQuery({ ...mailAccountQuery, enabled: canMail })
  const { data: mailUnread } = useQuery(mailUnreadQuery(canMail && !!mailAccount))

  const personal: NavEntry[] = [
    // порядок — две пары: своё (мой день, моё) и общение (чат, почта)
    { id: 'today', to: '/today', icon: Sun, label: t('myDay') },
    { id: 'personal', to: '/personal', search: {}, icon: Lock, label: t('personal') },
    { id: 'chat', to: '/chat', search: {}, icon: MessageCircle, label: t('chat'), badge: chatUnread ?? 0 },
    ...(canMail ? [{ id: 'mail', to: '/mail', search: {}, icon: Mail, label: t('mail'), badge: mailUnread ?? 0 }] : []),
  ]
  const company: NavEntry[] = [
    { id: 'people', to: '/people', search: {}, icon: Contact, label: t('people') },
    ...(isExternal
      ? []
      : [
          { id: 'staff', to: '/staff', search: {}, icon: UsersRound, label: t('staff') },
          { id: 'company-procurement', to: '/procurement', search: {}, icon: ShoppingCart, label: t('procurement') },
        ]),
    ...(tenantPerms?.includes('admin.roles') ? [{ id: 'roles', to: '/roles', search: {}, icon: ShieldCheck, label: t('roles') }] : []),
  ]
  return {
    personal,
    company,
    projects: { id: 'projects', to: '/projects', icon: Building2, label: t('projects'), exact: true } satisfies NavEntry as NavEntry,
    inbox: { id: 'inbox', to: '/inbox', search: { tab: 'all' }, icon: Bell, label: t('notificationsTitle') } satisfies NavEntry as NavEntry,
  }
}
