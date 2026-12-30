import { useParams } from '@tanstack/react-router'
import { PanelLeftClose, PanelLeftOpen, Plus, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useCreateActions } from '@/components/app-shell/create-actions'
import { toggleSidebar, useSidebarHidden } from '@/components/app-shell/sidebar-state'
import { tr } from '@/lib/tr'
import { UserMenu } from '@/components/app-shell/user-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { AssistantButton } from '@/features/assistant/chat/button'
import { NotificationsPopover } from '@/features/notifications/bell'
import { openSearch } from '@/features/search/command-palette'

/**
 * Верхняя панель на десктопе (от 1024 px): поиск, быстрое создание, уведомления и профиль.
 * Вся навигация (проекты и их разделы) — в боковой панели.
 */
export function DesktopHeader() {
  const { t } = useTranslation()
  const { code } = useParams({ strict: false }) as { code?: string }
  const { actions: createItems } = useCreateActions(code)
  const sidebarHidden = useSidebarHidden()

  return (
    <header className="print:!hidden sticky top-0 z-30 hidden h-14 items-center gap-1 border-b bg-card px-4 shadow-soft lg:flex">
      <button
        type="button"
        onClick={toggleSidebar}
        aria-pressed={!sidebarHidden}
        aria-label={sidebarHidden ? tr('Развернуть боковую панель') : tr('Свернуть боковую панель')}
        title={`${sidebarHidden ? tr('Развернуть боковую панель') : tr('Свернуть боковую панель')} (Ctrl + \\)`}
        className="-ml-1.5 mr-1 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {sidebarHidden ? <PanelLeftOpen className="size-[18px]" /> : <PanelLeftClose className="size-[18px]" />}
      </button>
      <button
        type="button"
        onClick={openSearch}
        className="flex h-9 w-full max-w-xl items-center gap-2 rounded-md border bg-background px-3 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Search className="size-4 shrink-0" />
        <span className="truncate">{t('searchPlaceholder')}</span>
        <kbd className="ml-auto shrink-0 rounded border px-1.5 text-xs">Ctrl K</kbd>
      </button>

      <div className="ml-auto flex items-center gap-1">
        {createItems.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex h-9 items-center gap-1.5 rounded-md bg-signal px-3 text-sm font-semibold text-signal-foreground outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Plus className="size-4" /> {t('create')}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{t('quickCreate', { code })}</DropdownMenuLabel>
              {createItems.map((it) => (
                <DropdownMenuItem key={it.key} onSelect={it.go}>
                  <it.icon /> {it.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <AssistantButton variant="header" />
        <NotificationsPopover variant="header" />
        <UserMenu variant="header" />
      </div>
    </header>
  )
}
