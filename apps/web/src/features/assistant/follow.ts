import type { QueryClient } from '@tanstack/react-query'
import { assistantEvents, errorOf, type ErrorCode } from '@/features/assistant/chat/stream'
import { currentLocale, type LanguageCode } from '@/lib/i18n'

/** Ответы помощника прямо в письме: живут в памяти вкладки, закрыли блок или ушли — запрос останавливается. Блоки — block.tsx */

export class LetterError extends Error {
  code: ErrorCode
  constructor(code: ErrorCode) {
    super(code)
    this.code = code
  }
}

/** Ответ по мере готовности: каждое событие сразу попадает в кеш, поэтому текст растёт на глазах */
export async function follow<T, E extends { type: string }>(
  body: Record<string, unknown>, signal: AbortSignal, client: QueryClient, key: readonly unknown[], start: T, step: (s: T, e: E) => T, ready: (s: T) => boolean,
): Promise<T> {
  let state = start // в кеш — только с первым событием: иначе остановленный сразу запрос выглядел бы готовым ответом
  try {
    for await (const e of assistantEvents<E | { type: 'error'; code: ErrorCode }>(body, signal)) {
      if (e.type === 'error') throw new LetterError((e as { code: ErrorCode }).code)
      state = step(state, e as E)
      client.setQueryData(key, state)
    }
  } catch (e) {
    throw signal.aborted || e instanceof LetterError ? e : new LetterError(await errorOf(e))
  }
  if (!ready(state)) throw new LetterError('failed') // связь оборвалась
  return state
}
export const siteLanguage = () => currentLocale().slice(0, 2) as LanguageCode
export const KEEP = { gcTime: 30 * 60_000, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false } as const
/** Дописанный ответ второй раз не спрашиваем; прерванный (ушли из письма) остаётся в кеше недописанным и начинается заново */
export const fresh = (ready: boolean | undefined) => (ready ? Infinity : 0)
