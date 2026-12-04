import { useEffect, useSyncExternalStore } from 'react'

/**
 * Недавно открытые проекты (коды, свежий первым) — для переключателя проекта и списка в боковой панели.
 * Помнится в этом браузере; хранятся только коды проектов.
 */
const KEY = 'buildos.recent-projects'
const MAX = 8
const listeners = new Set<() => void>()

function read(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v.map(String).slice(0, MAX) : []
  } catch {
    return []
  }
}

let recent = read()

function remember(code: string): void {
  if (recent[0] === code) return
  recent = [code, ...recent.filter((c) => c !== code)].slice(0, MAX)
  try {
    localStorage.setItem(KEY, JSON.stringify(recent))
  } catch {
    /* приватный режим: просто не запомним */
  }
  for (const l of listeners) l()
}

/** Коды недавних проектов; открытый сейчас проект запоминается первым. */
export function useRecentProjects(openCode: string | undefined): string[] {
  useEffect(() => {
    if (openCode) remember(openCode)
  }, [openCode])
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => recent,
    () => recent,
  )
}

/** Проекты по порядку: сначала недавние (в порядке открытия), затем остальные — как пришли. */
export function byRecent<T extends { code: string }>(projects: readonly T[], recentCodes: readonly string[]): T[] {
  const rank = new Map(recentCodes.map((c, i) => [c, i]))
  return [...projects].sort((a, b) => (rank.get(a.code) ?? MAX) - (rank.get(b.code) ?? MAX))
}
