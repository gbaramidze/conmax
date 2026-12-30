import { useQuery } from '@tanstack/react-query'
import { Link, useParams, useRouterState } from '@tanstack/react-router'
import { Building2, ChevronDown, LayoutGrid, ListChecks, Menu, MessageCircle, Plus, Search, Sun } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BrandMark } from '@/components/app-shell/brand'
import { CreateSheet } from '@/components/app-shell/create-sheet'
import { MenuSheet } from '@/components/app-shell/menu-sheet'
import { isEntryActive, useGeneralNav } from '@/components/app-shell/nav-model'
import { sectionOfPath } from '@/components/app-shell/project-nav'
import { ProjectCode, ProjectPicker, useGoToProject } from '@/components/app-shell/project-switcher'
import { SheetHandle } from '@/components/app-shell/sheet-handle'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { AssistantButton } from '@/features/assistant/chat/button'
import { BadgeCount, NotificationBell } from '@/features/notifications/bell'
import { projectByCodeQuery } from '@/features/projects/api'
import { openSearch } from '@/features/search/command-palette'
import { DEFAULT_TASK_SEARCH } from '@/features/tasks/api'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

/** Верхняя панель на телефоне. В проекте слева его название — нажатие меняет проект; вне проекта — название страницы. */
export function TopBar() {
  const { t } = useTranslation()
  const { code } = useParams({ strict: false }) as { code?: string }
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const { data: project } = useQuery({ ...projectByCodeQuery(code ?? ''), enabled: !!code })
  const { personal, company } = useGeneralNav()
  const [switching, setSwitching] = useState(false)
  const goTo = useGoToProject()

  let title = [...personal, ...company].find((e) => isEntryActive(e, pathname))?.label ?? t('projects')
  if (pathname.startsWith('/inbox')) title = t('notificationsTitle')
  else if (pathname.startsWith('/settings')) title = t('settings')
  else if (/^\/(profile|signatures|verify)/.test(pathname)) title = t('profileTitle')

  return (
    <header className="print:!hidden sticky top-0 z-20 flex h-14 items-center gap-1 border-b bg-background/95 pl-2 pr-1 backdrop-blur lg:hidden">
      {code ? (
        <h1 className="flex min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setSwitching(true)}
            aria-haspopup="dialog"
            aria-expanded={switching}
            aria-label={`${tr('Сменить проект')}: ${project ? `${project.code} · ${project.name}` : code}`}
            className="flex h-11 min-w-0 max-w-full items-center gap-2 rounded-lg px-2 text-base font-semibold outline-none active:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ProjectCode code={code} active className="h-6 px-2 text-xs" />
            <span className="min-w-0 truncate">{project?.name}</span>
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </h1>
      ) : (
        <>
          <Link to="/projects" aria-label={t('toProjects')} className="flex size-11 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <BrandMark className="h-8" />
          </Link>
          {/* длинный заголовок (грузинский) обрезается многоточием, а не залезает под кнопки справа */}
          <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h1>
        </>
      )}
      <div className="flex shrink-0 items-center">
        <button
          type="button"
          onClick={openSearch}
          aria-label={t('search')}
          className="flex size-11 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Search className="size-5" />
        </button>
        <AssistantButton variant="mobile" />
        <NotificationBell />
      </div>

      <Sheet open={switching} onOpenChange={setSwitching}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            ;(e.currentTarget as HTMLElement | null)?.focus()
          }}
          className="max-h-[80svh] gap-0 rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)] outline-none lg:hidden"
        >
          <SheetHandle onClose={() => setSwitching(false)} />
          <SheetTitle className="px-5 pb-2.5 text-lg font-semibold">{tr('Сменить проект')}</SheetTitle>
          <SheetDescription className="sr-only">{tr('Выберите проект — откроется тот же раздел.')}</SheetDescription>
          <ProjectPicker
            touch
            current={code}
            onPick={(c) => {
              setSwitching(false)
              goTo(c)
            }}
          />
          <Link
            to="/projects"
            onClick={() => setSwitching(false)}
            className="mx-2.5 flex min-h-14 shrink-0 items-center gap-3 border-t px-2.5 text-base outline-none active:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <Building2 className="size-5 text-muted-foreground" aria-hidden /> {tr('Все проекты')}
          </Link>
        </SheetContent>
      </Sheet>
    </header>
  )
}

const tab =
  'relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 px-0.5 text-center text-xs leading-none [&:lang(ka)]:text-[11px] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
const tabActive = "font-semibold text-foreground before:absolute before:inset-x-3 before:top-0 before:h-[3px] before:rounded-b before:bg-signal before:content-['']"

/**
 * Нижняя полоса на телефоне и планшете. Первые две кнопки зависят от места (в проекте — «Обзор» и «Задачи», вне его —
 * «Мой день» и «Проекты»), «+», «Чат» и «Меню» всегда на своих местах. Все остальные разделы — в «Меню».
 */
export function BottomNav() {
  const { t } = useTranslation()
  const { code } = useParams({ strict: false }) as { code?: string }
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const { personal } = useGeneralNav()
  const badge = (id: string) => personal.find((e) => e.id === id)?.badge ?? 0
  const [menu, setMenu] = useState(false)
  const [create, setCreate] = useState(false)

  const onOverview = !!code && pathname.replace(/\/$/, '') === `/projects/${code}`
  const onTasks = !!code && sectionOfPath(pathname)?.item.id === 'tasks'
  const state = (on: boolean) => ({ className: cn(tab, on && tabActive), 'aria-current': on ? ('page' as const) : undefined })

  return (
    <>
      <nav data-bottom-nav aria-label={t('mainNav')} className="print:!hidden fixed inset-x-0 bottom-0 z-30 border-t bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">
        <div className="mx-auto flex h-[calc(4rem-1px)] max-w-xl">
          {code ? (
            <>
              <Link to="/projects/$code" params={{ code }} {...state(onOverview)}>
                <LayoutGrid className="size-[22px]" aria-hidden /> <span className="max-w-full truncate py-px">{t('overview')}</span>
              </Link>
              <Link to="/projects/$code/tasks" params={{ code }} search={DEFAULT_TASK_SEARCH} {...state(onTasks)}>
                <ListChecks className="size-[22px]" aria-hidden /> <span className="max-w-full truncate py-px">{t('tasks')}</span>
              </Link>
            </>
          ) : (
            <>
              <Link to="/today" {...state(pathname.startsWith('/today'))}>
                <Sun className="size-[22px]" aria-hidden /> <span className="max-w-full truncate py-px">{t('myDay')}</span>
              </Link>
              <Link to="/projects" {...state(pathname.startsWith('/projects'))}>
                <Building2 className="size-[22px]" aria-hidden /> <span className="max-w-full truncate py-px">{t('projects')}</span>
              </Link>
            </>
          )}
          <button type="button" onClick={() => setCreate(true)} aria-haspopup="dialog" aria-expanded={create} aria-label={t('create')} className="flex flex-1 items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-signal text-signal-foreground transition-transform active:scale-95 motion-reduce:transition-none">
              <Plus className="size-6" strokeWidth={2.25} aria-hidden />
            </span>
          </button>
          <Link to="/chat" search={{}} {...state(pathname.startsWith('/chat'))} aria-label={badge('chat') ? t('chatUnread', { count: badge('chat') }) : undefined}>
            <span className="relative">
              <MessageCircle className="size-[22px]" aria-hidden />
              <BadgeCount value={badge('chat')} className="absolute -right-3 -top-1.5 min-w-4 px-1 text-[11px] leading-4 ring-2 ring-card" />
            </span>
            <span className="max-w-full truncate py-px">{t('chat')}</span>
          </Link>
          <button type="button" onClick={() => setMenu(true)} aria-haspopup="dialog" aria-expanded={menu} className={tab}>
            <span className="relative">
              <Menu className="size-[22px]" aria-hidden />
              {/* почта — внутри меню: точка подсказывает, что там есть непрочитанное */}
              {badge('mail') > 0 && <span className="absolute -right-1 -top-0.5 size-2.5 rounded-full bg-signal ring-2 ring-card" aria-hidden />}
            </span>
            <span className="max-w-full truncate py-px">{t('menu')}</span>
          </button>
        </div>
      </nav>
      <MenuSheet code={code} open={menu} onOpenChange={setMenu} />
      <CreateSheet code={code} open={create} onOpenChange={setCreate} />
    </>
  )
}
