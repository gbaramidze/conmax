import '@/lib/i18n'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from '@/components/ui/sonner'
import { ExternalLinkDialog } from '@/components/external-link-dialog'
import { AppShellSkeleton } from '@/components/page-skeleton'
import { AuthProvider, useAuth } from '@/features/auth/auth-provider'
import { router } from '@/router'
import { syncLanguageWithProfile } from '@/lib/i18n'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
})

function App() {
  const auth = useAuth()

  // Смена статуса авторизации → перепроверить guard-ы маршрутов
  useEffect(() => {
    if (auth.status !== 'loading') void router.invalidate()
  }, [auth.status])

  // Другой пользователь в том же браузере не должен видеть закэшированные данные предыдущего
  const userId = auth.session?.user.id ?? null
  const lastUserId = useRef(userId)
  useEffect(() => {
    if (lastUserId.current !== userId) {
      queryClient.clear()
      lastUserId.current = userId
    }
  }, [userId])

  useEffect(() => {
    if (userId && auth.status === 'ready') void syncLanguageWithProfile(userId)
  }, [userId, auth.status])

  // пока читается сессия — каркас приложения, а не белый экран (на /login и т. п. он мелькнёт лишь на миг)
  if (auth.status === 'loading') return <AppShellSkeleton />
  return <RouterProvider router={router} context={{ auth, queryClient }} />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <App />
        <ExternalLinkDialog />
        <Toaster />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
)
