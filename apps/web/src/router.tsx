import { createRouter } from '@tanstack/react-router'
import type { QueryClient } from '@tanstack/react-query'
import type { AuthState } from '@/features/auth/auth-provider'
import { routeTree } from './routeTree.gen'
import { PageSkeleton } from '@/components/page-skeleton'

export interface RouterContext {
  auth: AuthState
  queryClient: QueryClient
}

export const router = createRouter({
  routeTree,
  context: {} as RouterContext,
  defaultPreload: 'intent',
  // Пока страница грузится — её каркас (серые блоки), а не старая страница без признаков жизни.
  // 250 мс: быстрые переходы каркас не мигают; раз показался — держится 300 мс, без дёрганья
  defaultPendingComponent: () => <PageSkeleton />,
  defaultPendingMs: 250,
  defaultPendingMinMs: 300,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
