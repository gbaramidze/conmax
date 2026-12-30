// Модель помощника. Какая — решают настройки, остальной код о ней не знает:
//   ASSISTANT_GEMINI_KEY   — ключ Google AI Studio: отвечает Gemini. Убрали ключ — снова своя модель
//   ASSISTANT_GEMINI_MODEL — имя модели Google, если нужна другая
//   ASSISTANT_GEMINI_PAID  — 1, если у проекта Google включена оплата: бесплатные запросы Google использует для своих продуктов
//   ASSISTANT_GEMINI_URL   — другой адрес вместо Google: посредник или проверка
//   ASSISTANT_LLM_URL      — своя модель (Ollama), например http://host.docker.internal:11434
//   ASSISTANT_LLM_MODEL    — её имя в Ollama
// Ничего не задано — помощника нет: сайт не показывает кнопку.
import { googleModel } from './google.ts'
import type { Message, Model, Progress } from './model-types.ts'
import { ownModel } from './own.ts'
import { MODEL_TOOLS, SYSTEM } from './prompt.ts'

export { type Message, ModelProblem, type ToolCall } from './model-types.ts'

const env = (name: string) => (Deno.env.get(name) ?? '').trim()
const KEY = env('ASSISTANT_GEMINI_KEY')
const OWN = { url: env('ASSISTANT_LLM_URL').replace(/\/$/, ''), name: env('ASSISTANT_LLM_MODEL') }

export const google = !!KEY
export const configured = google || (!!OWN.url && !!OWN.name)
/** Что сайт говорит людям о том, куда уходят тексты */
export const terms: 'own' | 'google' | 'google_free' = !google ? 'own' : env('ASSISTANT_GEMINI_PAID') === '1' ? 'google' : 'google_free'
const model: Model = google ? googleModel(KEY, env('ASSISTANT_GEMINI_MODEL') || 'gemini-3.5-flash-lite', env('ASSISTANT_GEMINI_URL') || undefined) : ownModel(OWN.url, OWN.name)

/** Сколько текста давать за раз: своей маленькой модели — чтобы поместилось и она не терялась, Gemini прочтёт и сотню страниц */
export const sized = (own: number, big: number) => (google ? big : own)

/**
 * Прочитать чужой текст (письмо): без инструментов и без разговора, ответ строго по форме.
 * null — ответ не уложился в длину или испорчен.
 */
export async function read(messages: Message[], form: unknown, limit: number, signal: AbortSignal, progress?: Progress): Promise<unknown> {
  const { text } = await model.write(messages, limit, signal, progress, form)
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Переписать чужой текст (перевод): тоже без инструментов, ответ — обычный текст */
export const rewrite = (messages: Message[], limit: number, signal: AbortSignal, progress: Progress, temperature = 0) => model.write(messages, limit, signal, progress, undefined, temperature)

export const chat = (messages: Message[], signal: AbortSignal) => model.chat(messages, MODEL_TOOLS, 220, signal)

/** Своя модель: загрузить и дать ей заранее прочитать правила, тогда первый вопрос не ждёт полторы минуты */
export const warm = () => model.chat([{ role: 'system', content: SYSTEM }, { role: 'user', content: 'Hello' }], MODEL_TOOLS, 1, AbortSignal.timeout(180_000))
export const state = () => model.state()
