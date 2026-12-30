import { createFileRoute, Outlet, redirect, useRouterState } from '@tanstack/react-router'
import { lazy, Suspense, useEffect } from 'react'
import { cn } from '@/lib/utils'
import { BottomNav, TopBar } from '@/components/app-shell/mobile-nav'
import { DesktopHeader } from '@/components/app-shell/desktop-header'
import { NavProgress } from '@/components/app-shell/nav-progress'
import { AppShellSkeleton } from '@/components/page-skeleton'
import { Sidebar } from '@/components/app-shell/sidebar'
import { toggleSidebar, useSidebarHidden } from '@/components/app-shell/sidebar-state'
import { useAssistantAvailable } from '@/features/assistant/chat/button'
import { setAssistantOwner, useAssistantOpen } from '@/features/assistant/chat/store'
import { meQuery } from '@/features/auth/api'
import { useAuth } from '@/features/auth/auth-provider'
import { PASSWORD_RECOVERY_KEY } from '@/lib/supabase'
import { useChatRealtime, usePresencePing } from '@/features/chat/presence'
import { useAppBadge } from '@/features/notifications/app-badge'
import { useNotificationsRealtime } from '@/features/notifications/bell'
import { InstallBanner } from '@/features/pwa/install-banner'
import { CommandPalette } from '@/features/search/command-palette'
import { useMailtoLinks } from '@/features/mail/mailto'

const AssistantPanel = lazy(() => import('@/features/assistant/chat/panel'))

export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context }) => {
    if (context.auth.status === 'signed_out' || context.auth.status === 'mfa_required') throw redirect({ to: '/login' })
    if (context.auth.status === 'no_tenant') throw redirect({ to: '/onboarding' })
    // Приглашённый пользователь сначала задаёт пароль
    const me = await context.queryClient.ensureQueryData(meQuery)
    if (me.status === 'invited') throw redirect({ to: '/set-password' })
    // Пришёл по ссылке «задать новый пароль»: сначала пароль
    if (sessionStorage.getItem(PASSWORD_RECOVERY_KEY)) throw redirect({ to: '/reset-password' })
  },
  // пока грузится профиль, каркаса приложения ещё нет — рисуем его заглушку целиком
  pendingComponent: AppShellSkeleton,
  component: AppLayout,
})

/**
 * Каркас: на десктопе (≥1024px) — компактная тёмная боковая панель с навигацией и светлая верхняя панель
 * (поиск, создание, уведомления, профиль); на телефоне и планшете — верхняя панель и нижняя навигация.
 * Рамка приложения на всю ширину; ограничение ширины — только у основного содержимого.
 */
function AppLayout() {
  useNotificationsRealtime()
  useChatRealtime()
  usePresencePing()
  useAppBadge()
  useMailtoLinks()
  const sidebarHidden = useSidebarHidden()
  const assistantAvailable = useAssistantAvailable()
  const assistant = useAssistantOpen() && assistantAvailable
  // До открытия панели: «Кратко» в письме открывает её вместе с вопросом, и узнавание человека не должно его прервать
  const userId = useAuth().session?.user.id
  useEffect(() => {
    if (userId) setAssistantOwner(userId)
  }, [userId])
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  // Доски проекта занимают всю ширину экрана: колонки уходят вправо, как в Trello
  const fullBleed = /^\/projects\/[^/]+\/boards\/?$/.test(pathname)
  // Почта на десктопе — приложение во весь экран под верхней панелью (папки · письма · письмо), без полей
  const app = pathname === '/mail'
  // Документы — окно проводника от края до края, без полей (снизу на телефоне остаётся место под нижнее меню)
  // Чат на телефоне — список от края до края, между верхней панелью и нижним меню
  const chat = pathname === '/chat'
  const explorer = /^\/projects\/[^/]+\/documents\/?$/.test(pathname)

  // Ctrl + \ — свернуть или развернуть боковую панель
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault()
        toggleSidebar()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div
      className={cn('min-h-svh print:!px-0', sidebarHidden ? 'lg:pl-16' : 'lg:pl-[17rem]', assistant && 'min-[90rem]:pr-96')}
      // ширина боковой панели и помощника — для экранов, прибитых к краям окна (чат)
      style={{ '--sidebar-w': sidebarHidden ? '4rem' : '17rem', '--assistant-w': assistant ? '24rem' : '0px' } as React.CSSProperties}
    >
      <NavProgress />
      <Sidebar rail={sidebarHidden} />
      <DesktopHeader />
      <InstallBanner />
      <TopBar />
      <main
        className={cn(
          'mx-auto w-full px-4 pb-24 pt-5 sm:px-6 lg:px-8 lg:pb-10 lg:pt-6 print:!max-w-none print:!p-0',
          fullBleed || app || explorer ? 'max-w-none' : 'max-w-[80rem]',
          app && 'lg:!p-0',
          explorer && '!px-0 !pt-0 lg:!pb-0',
          chat && 'max-lg:!max-w-none max-lg:!px-0 max-lg:!pb-[calc(4rem+env(safe-area-inset-bottom))] max-lg:!pt-0',
        )}
      >
        <Outlet />
      </main>
      <BottomNav />
      <CommandPalette />
      {assistant && (
        <Suspense fallback={null}>
          <AssistantPanel />
        </Suspense>
      )}
    </div>
  )
}
