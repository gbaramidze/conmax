// Google Gemini с ключом AI Studio. Письма, вложения и данные карточек уходят в Google: сайт говорит об этом людям (index.ts, status).
// Описание запросов — https://ai.google.dev/api/generate-content. Ключ — только в заголовке: в адрес и в журнал он не попадает.
import { type Message, type Model, ModelProblem, type Said, type ToolCall } from './model-types.ts'

export const GOOGLE_URL = 'https://generativelanguage.googleapis.com'
/** Размышления Gemini входят в длину ответа; платим за написанное, а не за предел */
const roomFor = (limit: number) => limit * 2 + 4000
const RETRIES = 3
/** Лимит на минуту пережидаем, если Google просит не больше */
const MAX_WAIT_MS = 35_000

type Json = Record<string, unknown>
interface Part { text?: string; thought?: boolean; functionCall?: { name: string; args?: Json; id?: string } }
interface Reply {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
  error?: { code?: unknown; status?: string; message?: string }
}

const parsed = (s: string): unknown => {
  try {
    return JSON.parse(s)
  } catch {
    return s
  }
}

/**
 * Разговор в виде Gemini. Вызовы одного ответа и их результаты идут группами: сначала все вызовы как были, потом все результаты.
 * Вызов без подписи Google (место выбрал человек, а не модель) передаётся текстом: выдуманный вызов Gemini не принимает.
 */
export function toGoogle(messages: Message[]): { systemInstruction?: { parts: Json[] }; contents: { role: 'user' | 'model'; parts: Json[] }[] } {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
  const contents: { role: 'user' | 'model'; parts: Json[] }[] = []
  const add = (role: 'user' | 'model', ...parts: Json[]) => {
    const last = contents.at(-1)
    if (last?.role === role) last.parts.push(...parts)
    else contents.push({ role, parts })
  }
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.role === 'system' || m.role === 'tool') continue
    const call = m.tool_calls?.[0]
    if (!call) {
      add(m.role === 'user' ? 'user' : 'model', ...(m.files ?? []).map((f) => ({ inlineData: { mimeType: f.mime, data: f.data } })), { text: m.content })
      continue
    }
    if (!call.google) {
      const result = messages[i + 1]?.role === 'tool' ? messages[i + 1].content : ''
      add('user', { text: `[CONMAX has already shown the card of ${call.function.name} ${JSON.stringify(call.function.arguments)}. Its data:]\n${result}` })
      continue
    }
    const group: { call: ToolCall; result: string }[] = []
    const { reply } = call.google
    for (; messages[i]?.tool_calls?.[0]?.google?.reply === reply; i += 2) group.push({ call: messages[i].tool_calls![0], result: messages[i + 1]?.content ?? '{}' })
    i--
    // два ответа модели подряд склеивать нельзя: у каждого своя подпись
    contents.push({ role: 'model', parts: group.map((g) => g.call.google!.part as Json) })
    contents.push({
      role: 'user',
      parts: group.map((g) => {
        const asked = (g.call.google!.part as Part).functionCall!
        const { name, arguments: args } = g.call.function
        // инструмент и условия код мог поправить (prompt.ts, rightScope): модель должна знать, что сделано на самом деле
        const changed = asked.name !== name || JSON.stringify(asked.args ?? {}) !== JSON.stringify(args)
        return { functionResponse: { name: asked.name, ...(asked.id ? { id: asked.id } : {}), response: { ...(changed ? { done: { tool: name, arguments: args } } : {}), result: parsed(g.result) } } }
      }),
    })
  }
  return { ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents }
}

/** Инструменты: форма условий — обычная JSON Schema; у инструмента без условий её нет совсем */
export const declarations = (tools: unknown[]) =>
  (tools as { function: { name: string; description: string; parameters: { properties?: Json } } }[]).map(({ function: f }) => ({
    name: f.name, description: f.description, ...(Object.keys(f.parameters.properties ?? {}).length > 0 ? { parametersJsonSchema: f.parameters } : {}),
  }))

/** Отказ Google: что сказать человеку и через сколько пробовать снова (null — бесполезно) */
export function refusal(status: number, body: string, retryAfter: string | null): { code: ModelProblem['code'] | null; wait: number | null } {
  if (status === 429) {
    if (/PerDay|quota_exceeded/i.test(body)) return { code: 'quota', wait: null }
    const asked = /"retryDelay"\s*:\s*"([\d.]+)s"/.exec(body)?.[1] ?? retryAfter
    const wait = asked && Number(asked) >= 0 ? Number(asked) * 1000 + 500 : 8000
    return { code: 'busy', wait: wait <= MAX_WAIT_MS ? wait : null }
  }
  if (status === 408 || status >= 500) return { code: 'busy', wait: 1500 }
  if ([401, 402, 403, 404].includes(status) || /API_KEY|API key|FAILED_PRECONDITION|failed_precondition/.test(body)) return { code: 'key', wait: null }
  return { code: null, wait: null }
}

/** Кусок потока: текст без размышлений */
const textOf = (r: Reply) => (r.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('')
/** Google отказался отвечать на этот текст */
const blocked = (r: Reply) => {
  const finish = r.candidates?.[0]?.finishReason
  return r.promptFeedback?.blockReason ?? (finish && !['STOP', 'MAX_TOKENS'].includes(finish) ? finish : null)
}

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(signal!.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal?.addEventListener('abort', stop, { once: true })
  })

export function googleModel(key: string, name: string, url = GOOGLE_URL): Model {
  const base = `${url}/v1beta/models/${name}`
  const headers = { 'x-goog-api-key': key, 'Content-Type': 'application/json' }
  let replies = 0
  let checked: { at: number; ok: boolean } | null = null

  async function request(method: string, body: Json, signal?: AbortSignal): Promise<Response> {
    const text = JSON.stringify(body)
    for (let i = 1; ; i++) {
      let res: Response
      try {
        res = await fetch(`${base}:${method}`, { method: 'POST', headers, signal, body: text })
      } catch (e) {
        if (signal?.aborted) throw e
        if (i < RETRIES) {
          await pause(1500 * i, signal)
          continue
        }
        throw new ModelProblem('busy', 'google: no connection')
      }
      if (res.ok) return res
      const said = await res.text()
      const { code, wait } = refusal(res.status, said, res.headers.get('retry-after'))
      if (wait !== null && i < RETRIES) {
        await pause(res.status === 429 ? wait : wait * i, signal)
        continue
      }
      const why = `google ${res.status} ${said.replace(/\s+/g, ' ').slice(0, 300)}`
      throw code ? new ModelProblem(code, why) : new Error(why)
    }
  }
  const config = (limit: number) => ({ maxOutputTokens: roomFor(limit), thinkingConfig: { thinkingLevel: 'low' } })

  return {
    async chat(messages, tools, limit, signal) {
      const res = await request('generateContent', { ...toGoogle(messages), tools: [{ functionDeclarations: declarations(tools) }], generationConfig: config(limit) }, signal)
      const out = (await res.json()) as Reply
      if (blocked(out)) console.error('assistant: google —', blocked(out))
      const reply = ++replies
      const calls = (out.candidates?.[0]?.content?.parts ?? []).filter((p) => p.functionCall)
      return {
        message: { role: 'assistant', content: textOf(out), tool_calls: calls.map((p) => ({ function: { name: p.functionCall!.name, arguments: p.functionCall!.args ?? {} }, google: { part: p, reply } })) },
        done_reason: out.candidates?.[0]?.finishReason === 'MAX_TOKENS' ? 'length' : 'stop',
      } satisfies Said
    },
    async write(messages, limit, signal, progress, form) {
      const generationConfig = { ...config(limit), ...(form ? { responseMimeType: 'application/json', responseJsonSchema: form } : {}) }
      const res = await request('streamGenerateContent?alt=sse', { ...toGoogle(messages), generationConfig }, signal)
      let text = ''
      let cut = false
      let buffer = ''
      const decoder = new TextDecoder()
      const take = (line: string) => {
        if (!line.startsWith('data:')) return
        const part = JSON.parse(line.slice(5)) as Reply
        if (part.error) throw new ModelProblem('busy', `google stream ${part.error.status ?? part.error.code ?? ''}`)
        if (blocked(part)) console.error('assistant: google —', blocked(part))
        text += textOf(part)
        cut ||= part.candidates?.[0]?.finishReason === 'MAX_TOKENS'
      }
      for await (const chunk of res.body!) {
        buffer += decoder.decode(chunk, { stream: true })
        for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
          take(buffer.slice(0, end).trim())
          buffer = buffer.slice(end + 1)
        }
        progress?.(text)
      }
      take(buffer.trim())
      return { text, cut }
    },
    /** Проверка ключа и имени модели: вопросов из лимита не тратит. Помним 10 минут */
    async state() {
      if (checked && Date.now() - checked.at < (checked.ok ? 600_000 : 30_000)) return checked.ok ? 'ready' : 'offline'
      try {
        const res = await fetch(base, { headers, signal: AbortSignal.timeout(6000) })
        if (!res.ok) console.error(`assistant: google ${res.status} ${(await res.text()).replace(/\s+/g, ' ').slice(0, 200)}`)
        checked = { at: Date.now(), ok: res.ok }
      } catch {
        checked = { at: Date.now(), ok: false }
      }
      return checked.ok ? 'ready' : 'offline'
    },
  }
}
