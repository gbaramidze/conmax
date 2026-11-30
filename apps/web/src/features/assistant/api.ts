import { queryOptions } from '@tanstack/react-query'
import type { AssistantRequest } from '@/features/assistant/request'
import { supabase } from '@/lib/supabase'

/** Подключения ИИ-помощника (Claude через MCP). Ключи хранятся в базе только хешами и сюда не попадают. */

/** Клиенты заведены в базе (mcp_clients); для подсказки и подписи нужны их номера и названия */
export const CLAUDE_CLIENT_ID = 'conmax-claude'
export const CLIENT_NAMES: Record<string, string> = { [CLAUDE_CLIENT_ID]: 'Claude', 'conmax-claude-code': 'Claude Code' }

export const assistantConnectionsQuery = queryOptions({
  queryKey: ['assistant', 'connections'],
  queryFn: async () => {
    const { data, error } = await supabase
      .from('mcp_connections')
      .select('id, client_id, created_at, last_used_at')
      .is('revoked_at', null)
      .order('created_at', { ascending: false })
    if (error) throw error
    return data
  },
})

export async function disconnectAssistant(id: string) {
  const { error } = await supabase.rpc('mcp_disconnect', { p_connection: id })
  if (error) throw error
}

/** Проверяет помощника и адрес возврата; ошибка — продолжать нельзя */
export const assistantInfoQuery = (request: AssistantRequest | null) =>
  queryOptions({
    queryKey: ['assistant', 'info', request?.clientId, request?.redirectUri],
    enabled: !!request,
    retry: false,
    gcTime: 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('mcp_auth_info', { p_client: request!.clientId, p_redirect: request!.redirectUri })
      if (error) throw error
      return data as { client_name: string; allowed: boolean }
    },
  })

export async function approveAssistant(request: AssistantRequest): Promise<string> {
  const { data, error } = await supabase.rpc('mcp_authorize', {
    p_client: request.clientId,
    p_redirect: request.redirectUri,
    p_challenge: request.challenge,
    p_resource: request.resource,
  })
  if (error) throw error
  return data
}
