import { queryOptions } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import type { Json } from '@/lib/database.types'

export interface AssistantStatus { enabled: boolean; terms: 'own' | 'google' | 'google_free'; /** читает сканы и фото */ pictures: boolean }

/** Настроена ли модель и чья она: нет — кнопки «Помощник» нет. Спрашиваем только у тех, кому выдано право. */
export const assistantStatusQuery = queryOptions({
  queryKey: ['assistant', 'status'],
  staleTime: Infinity,
  retry: false,
  queryFn: async () => {
    const { data, error } = await supabase.functions.invoke('assistant', { body: { action: 'status' } })
    if (error) throw error
    return data as AssistantStatus
  },
})

/** Открыли чат: модель начинает загружаться заранее. loading — загружается, offline — не отвечает. */
export const assistantWarmQuery = queryOptions({
  queryKey: ['assistant', 'warm'],
  retry: false,
  gcTime: 0,
  // пока не готова — переспрашиваем: предупреждение в панели исчезнет само
  refetchInterval: (query) => (query.state.data === 'ready' && query.state.status === 'success' ? false : 15_000),
  queryFn: async ({ client }) => {
    const loading = client.getQueryData(['assistant', 'warm']) === 'loading'
    const { data, error } = await supabase.functions.invoke('assistant', { body: { action: loading ? 'state' : 'warm' } })
    if (error) throw error
    return (data as { state: 'ready' | 'loading' | 'offline' }).state
  },
})

/** «Показать ещё» в карточке: следующая часть того же списка прямо из базы, без модели */
export async function moreRows(tool: string, args: Record<string, unknown>, offset: number): Promise<Record<string, unknown>[]> {
  const { data, error } = await supabase.rpc('assistant_tool', { p_tool: tool, p_args: { ...args, limit: 50, offset } as Json })
  if (error) throw error
  return (data as { items: Record<string, unknown>[] }).items
}
