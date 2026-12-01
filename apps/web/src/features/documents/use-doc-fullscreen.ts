import { useCanGoBack, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

/** Телефон: узкий экран или телефон, повёрнутый боком (широкий, но низкий). */
export const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px), (max-height: 500px) and (pointer: coarse)').matches

/** Оболочка просмотра на весь экран: на телефоне без полей, но с отступом от выреза и системной полоски. */
export const FULL_SHELL =
  'fixed inset-0 z-50 flex flex-col gap-2 bg-background py-3 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] ' +
  'max-md:gap-0 max-md:pb-[env(safe-area-inset-bottom)] max-md:pl-[env(safe-area-inset-left)] max-md:pr-[env(safe-area-inset-right)] max-md:pt-[env(safe-area-inset-top)]'

// Прокрутку страницы могут держать сразу два экрана (PDF и открытый поверх него DWG): отпускаем, когда закрыт последний
let locks = 0

/**
 * Просмотр документа на весь экран. Открыт сразу по ссылке ?full=1 и всегда на телефоне: тогда «Закрыть» (и Esc)
 * возвращает туда, откуда пришли, иначе — на обычную страницу документа. `active` — этот экран сейчас показан.
 */
export function useDocFullscreen({ code, startFull, active = true, onExit }: { code: string; startFull: boolean; active?: boolean; onExit?: () => void }) {
  const router = useRouter()
  const navigate = useNavigate()
  const canGoBack = useCanGoBack()
  const [opened] = useState(() => startFull || isPhone())
  const [full, setFull] = useState(opened)

  const close = () => {
    if (!opened) {
      setFull(false)
      onExit?.()
    } else if (canGoBack) router.history.back()
    else void navigate({ to: '/projects/$code/documents', params: { code }, search: {} })
  }
  const latest = useRef(close)
  useEffect(() => {
    latest.current = close
  })

  const on = full && active
  useEffect(() => {
    if (!on) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) latest.current()
    }
    locks += 1
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      locks -= 1
      if (locks === 0) document.body.style.overflow = ''
      window.removeEventListener('keydown', onKey)
    }
  }, [on])

  return { full, setFull, close }
}
