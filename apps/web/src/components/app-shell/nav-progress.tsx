import { useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

/**
 * Тонкая полоска вверху окна, пока открывается другая страница: сразу видно, что переход идёт.
 * Появляется через 100 мс — мгновенные переходы её не показывают.
 */
export function NavProgress() {
  const loading = useRouterState({ select: (s) => s.isLoading })
  const [delayPassed, setDelayPassed] = useState(false)

  useEffect(() => {
    if (!loading) return
    const t = setTimeout(() => setDelayPassed(true), 100)
    return () => {
      clearTimeout(t)
      setDelayPassed(false)
    }
  }, [loading])

  if (!loading || !delayPassed) return null
  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5 overflow-hidden bg-primary/15 print:hidden">
      <div className="nav-progress-bar h-full w-1/3 bg-primary" />
    </div>
  )
}
