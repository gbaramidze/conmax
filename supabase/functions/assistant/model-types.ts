// Общее для обеих моделей: своей (own.ts) и Google Gemini (google.ts). Какая работает — решают настройки, см. model.ts.

/** google — вызов ровно в том виде, как его прислал Gemini, с подписью: её нужно вернуть вместе с результатом. reply — номер его ответа */
export interface ToolCall { function: { name: string; arguments: Record<string, unknown> }; google?: { part: unknown; reply: number } }
export interface Picture { mime: string; data: string }
export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: ToolCall[]
  tool_name?: string
  /** скан или фото (base64); своя модель их не читает */
  files?: Picture[]
}
export interface Said { message: Message; done_reason?: string }
export type Progress = (text: string) => void

/**
 * Модель не ответила. offline — компьютер со своей моделью выключен; busy — сервис Google не отвечает или перегружен;
 * quota — лимит Google на сегодня исчерпан; key — ключ не подошёл, нет такой модели или не оплачен счёт
 */
export class ModelProblem extends Error {
  code: 'offline' | 'busy' | 'quota' | 'key'
  constructor(code: ModelProblem['code'], message: string) {
    super(message)
    this.code = code
  }
}

export interface Model {
  chat(messages: Message[], tools: unknown[], limit: number, signal?: AbortSignal): Promise<Said>
  /** form — ответ строго по этой форме (JSON Schema). cut — не уложился в длину */
  write(messages: Message[], limit: number, signal: AbortSignal, progress?: Progress, form?: unknown, temperature?: number): Promise<{ text: string; cut: boolean }>
  /** ready — отвечает; loading — компьютер отвечает, модель ещё не загружена; offline — не отвечает */
  state(): Promise<'ready' | 'loading' | 'offline'>
}
