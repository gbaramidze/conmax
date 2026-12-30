import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'

/** Запрос к функции `assistant` и поток её событий: каждое — строка «data: {…}» и пустая строка после неё */

export type ErrorCode =
  | 'offline' | 'busy' | 'quota' | 'key' | 'failed' | 'timeout' | 'limit' | 'denied' | 'signed_out'
  | 'mail_none' | 'mail_denied' | 'mail_reconnect' | 'mail_missing' | 'mail_failed'

/** Функция подаёт знак каждые 10 секунд, даже пока модель думает. Молчит дольше — связь пропала: иначе экран ждал бы вечно */
const SILENCE_MS = 35_000
async function read(reader: ReadableStreamDefaultReader<Uint8Array>) {
  let timer: number | undefined
  const silence = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error('silent')), SILENCE_MS)
  })
  try {
    return await Promise.race([reader.read(), silence])
  } finally {
    window.clearTimeout(timer)
  }
}

export async function* assistantEvents<T>(body: Record<string, unknown>, signal: AbortSignal): AsyncGenerator<T> {
  const { data, error } = await supabase.functions.invoke('assistant', { body, signal })
  if (error) throw error
  const stream = (data as Response).body
  if (!stream) throw new Error('empty')
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await read(reader)
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (line.startsWith('data: ')) yield JSON.parse(line.slice(6)) as T
      }
    }
  } finally {
    // дочитали — ничего не меняет, бросили раньше — закрывает соединение
    void reader.cancel().catch(() => {})
  }
}

export async function errorOf(e: unknown): Promise<ErrorCode> {
  if (!(e instanceof FunctionsHttpError)) return 'failed'
  const res = e.context as Response
  const code = ((await res.json().catch(() => null)) as { error?: string } | null)?.error
  if (code === 'limit' || code === 'denied') return code
  if (code === 'not_configured') return 'offline'
  return res.status === 401 ? 'signed_out' : 'failed'
}
