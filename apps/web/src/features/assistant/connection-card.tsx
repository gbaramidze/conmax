import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, Unplug } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { assistantConnectionsQuery, CLAUDE_CLIENT_ID, CLIENT_NAMES, disconnectAssistant } from '@/features/assistant/api'
import { myTenantPermissionsQuery } from '@/features/people/org-api'
import { currentLocale } from '@/lib/i18n'
import { tr } from '@/lib/tr'

/** Строка «Claude» в разделе «Подключения» профиля. Видна тем, у кого есть право или уже есть подключение. */
export function AssistantConnection() {
  const queryClient = useQueryClient()
  const { data: perms } = useQuery(myTenantPermissionsQuery)
  const { data: connections = [], isError } = useQuery(assistantConnectionsQuery)
  const allowed = perms?.includes('ai.connect') ?? false

  const disconnect = useMutation({
    mutationFn: disconnectAssistant,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['assistant'] })
      toast.success(tr('Помощник отключён. Доступ к данным закрыт.'))
    },
    onError: () => toast.error(tr('Не удалось отключить помощника. Попробуйте ещё раз.')),
  })

  if (!allowed && connections.length === 0 && !isError) return null
  const date = (v: string) => new Date(v).toLocaleString(currentLocale(), { dateStyle: 'medium', timeStyle: 'short' })

  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <div className="flex items-start gap-3">
        <Bot className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">Claude</span>
          <span className="block text-sm text-muted-foreground">
            {tr('Спрашивайте Claude о своих задачах, бюджете, документах и номерах. Он видит только то, что доступно вам, и ничего не может изменить.')}
          </span>
        </span>
      </div>

      {isError && <p role="alert" className="text-sm text-destructive">{tr('Не удалось загрузить подключения. Обновите страницу.')}</p>}

      {connections.length > 0 && (
        <ul className="flex flex-col gap-2">
          {connections.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-md border p-3">
              <span className="min-w-0 flex-1 text-sm">
                <span className="block font-medium">{CLIENT_NAMES[c.client_id] ?? c.client_id}</span>
                <span className="block text-muted-foreground">
                  {tr('подключён {{date}}', { date: date(c.created_at) })}
                  {' · '}
                  {c.last_used_at ? tr('последний запрос {{date}}', { date: date(c.last_used_at) }) : tr('запросов ещё не было')}
                </span>
              </span>
              <Button type="button" size="sm" variant="outline" disabled={disconnect.isPending} onClick={() => disconnect.mutate(c.id)}>
                <Unplug />
                {tr('Отключить')}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {allowed && (
        <details className="text-sm">
          <summary className="min-h-9 cursor-pointer content-center rounded-md font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {tr('Как подключить')}
          </summary>
          <div className="mt-2 flex flex-col gap-2 text-muted-foreground">
            <p>{tr('В Claude добавьте свой коннектор и укажите эти данные. Секрет клиента оставьте пустым. В корпоративном Claude коннектор добавляет владелец, а входит каждый сам.')}</p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
              <dt>{tr('Адрес')}</dt>
              <dd className="break-all font-mono text-foreground select-all">{`${window.location.origin}/mcp`}</dd>
              <dt>OAuth Client ID</dt>
              <dd className="break-all font-mono text-foreground select-all">{CLAUDE_CLIENT_ID}</dd>
            </dl>
          </div>
        </details>
      )}
    </div>
  )
}
