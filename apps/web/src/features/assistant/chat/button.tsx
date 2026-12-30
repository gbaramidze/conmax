import { useQuery } from '@tanstack/react-query'
import { Bot } from 'lucide-react'
import { assistantStatusQuery } from '@/features/assistant/chat/api'
import { toggleAssistant, useAssistantOpen } from '@/features/assistant/chat/store'
import { myTenantPermissionsQuery } from '@/features/people/org-api'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

/** Помощник доступен: выдано право «Спрашивать помощника» и на сервере настроена модель */
export function useAssistantAvailable(): boolean {
  const { data: perms } = useQuery(myTenantPermissionsQuery)
  const allowed = perms?.includes('ai.chat') ?? false
  const { data: status } = useQuery({ ...assistantStatusQuery, enabled: allowed })
  return allowed && status?.enabled === true
}

export function AssistantButton({ variant }: { variant: 'header' | 'mobile' }) {
  const available = useAssistantAvailable()
  const open = useAssistantOpen()
  if (!available) return null
  return (
    <button
      type="button"
      onClick={toggleAssistant}
      aria-pressed={open}
      data-assistant-button
      aria-label={tr('Помощник')}
      title={tr('Помощник: спросить о проекте или почте')}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
        variant === 'header' ? 'ml-1 h-9 gap-1.5 px-2.5 text-sm font-medium' : 'size-11',
        open && 'bg-muted text-foreground',
      )}
    >
      <Bot className="size-5" aria-hidden />
      {variant === 'header' && <span className="hidden xl:inline">{tr('Помощник')}</span>}
    </button>
  )
}
