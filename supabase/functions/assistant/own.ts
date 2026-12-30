// Своя модель (Ollama) на своём компьютере: тексты никуда не уходят.
import { type Message, type Model, ModelProblem, type Said } from './model-types.ts'

/** Одинаковый размер во всех запросах: иначе Ollama загружает модель заново */
const NUM_CTX = 8192
const KEEP_ALIVE = '15m'

export function ownModel(url: string, name: string): Model {
  async function request(body: Record<string, unknown>, signal?: AbortSignal, again = true): Promise<Response> {
    let res: Response
    try {
      res = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({ model: name, think: false, keep_alive: KEEP_ALIVE, ...body }),
      })
    } catch (e) {
      if (signal?.aborted) throw e
      throw new ModelProblem('offline', e instanceof Error ? e.message : 'fetch failed')
    }
    if (!res.ok) {
      const text = (await res.text()).slice(0, 200)
      // Модель упала (не хватило памяти видеокарты): ответ ещё не начат, а следующий запрос Ollama поднимет её заново
      if (again && res.status === 500 && /runner/i.test(text)) {
        console.error('assistant: model restarted —', text)
        return await request(body, signal, false)
      }
      if (res.status === 404 || res.status >= 502) throw new ModelProblem('offline', `${res.status} ${text}`)
      throw new Error(`model ${res.status} ${text}`)
    }
    return res
  }
  const options = (numPredict: number, temperature = 0) => ({ temperature, num_ctx: NUM_CTX, num_predict: numPredict })

  return {
    async chat(messages, tools, limit, signal) {
      const res = await request({ messages, tools, stream: false, options: options(limit) }, signal)
      return (await res.json()) as Said
    },
    async write(messages, limit, signal, progress, form, temperature) {
      const res = await request({ messages, ...(form ? { format: form } : {}), stream: true, options: options(limit, temperature) }, signal)
      let text = ''
      let cut = false
      let buffer = ''
      const decoder = new TextDecoder()
      for await (const chunk of res.body!) {
        buffer += decoder.decode(chunk, { stream: true })
        for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
          const row = buffer.slice(0, end)
          buffer = buffer.slice(end + 1)
          if (!row) continue
          const part = JSON.parse(row) as { message?: Message; done_reason?: string }
          text += part.message?.content ?? ''
          cut ||= part.done_reason === 'length'
        }
        progress?.(text)
      }
      return { text, cut }
    },
    async state() {
      try {
        const res = await fetch(`${url}/api/ps`, { signal: AbortSignal.timeout(4000) })
        if (!res.ok) return 'offline'
        const { models } = (await res.json()) as { models?: { name: string }[] }
        return models?.some((m) => m.name === name || m.name === `${name}:latest`) ? 'ready' : 'loading'
      } catch {
        return 'offline'
      }
    },
  }
}
