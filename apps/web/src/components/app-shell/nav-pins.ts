import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '@/features/auth/auth-provider'
import { supabase } from '@/lib/supabase'
import { tr } from '@/lib/tr'

/** Что закреплено, пока человек ничего не менял (раздел, которого нет в проекте или на который нет прав, не показывается). */
const DEFAULT_PINS = ['tasks', 'documents', 'budget']
/** Столько же допускает `set_my_nav_pins` в базе (миграция 193). */
const MAX_PINS = 12

const navPinsQuery = (userId: string | undefined) =>
  queryOptions({
    queryKey: ['nav-pins', userId ?? null],
    enabled: !!userId,
    staleTime: 5 * 60_000,
    // меню должно работать и без ответа: тогда показывается набор по умолчанию
    retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.from('users').select('nav_pins').eq('id', userId!).single()
      if (error) throw error
      return data.nav_pins
    },
  })

/**
 * Закреплённые разделы меню (ключи из `project-nav.ts`, по порядку). Хранятся в профиле: на компьютере и телефоне одни и те же,
 * во всех проектах одинаковые.
 */
export function useNavPins() {
  const userId = useAuth().session?.user.id
  const queryClient = useQueryClient()
  const query = navPinsQuery(userId)
  const { data, isPending } = useQuery(query)
  const pins = data ?? DEFAULT_PINS

  const save = useMutation({
    mutationKey: ['nav-pins'],
    // запросы идут по очереди: последним сохранится последнее нажатие
    scope: { id: 'nav-pins' },
    mutationFn: async (next: string[]) => {
      const { error } = await supabase.rpc('set_my_nav_pins', { p_pins: next })
      if (error) throw error
    },
    onError: () => toast.error(tr('Не удалось сохранить закреплённые разделы.')),
    onSettled: () => {
      // пока сохраняется следующее нажатие, ответ сервера вернул бы старый набор
      if (queryClient.isMutating({ mutationKey: ['nav-pins'] }) === 1) void queryClient.invalidateQueries({ queryKey: query.queryKey })
    },
  })

  const toggle = (id: string) => {
    const now = queryClient.getQueryData(query.queryKey) ?? DEFAULT_PINS
    if (!now.includes(id) && now.length >= MAX_PINS) {
      toast.info(tr('Можно закрепить не больше {{n}} разделов. Открепите ненужный.', { n: MAX_PINS }))
      return
    }
    const next = now.includes(id) ? now.filter((p) => p !== id) : [...now, id]
    void queryClient.cancelQueries({ queryKey: query.queryKey })
    queryClient.setQueryData(query.queryKey, next)
    save.mutate(next)
  }

  return { pins, loading: isPending, toggle }
}
