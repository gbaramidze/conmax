/**
 * Запрос ИИ-помощника на подключение (OAuth, страница /oauth/consent).
 *
 * Строку запроса берём прямо из адреса при загрузке файла, до роутера: он разбирает параметры как JSON и может переписать
 * `state` (например, «123» станет числом), а его нужно вернуть помощнику без изменений. Запрос лежит в sessionStorage
 * этой вкладки, поэтому переживает вход с паролем и кодом.
 */

export const CONSENT_PATH = '/oauth/consent'
const KEY = 'buildos:assistant-request'
const MAX_AGE_MS = 10 * 60_000

if (window.location.pathname.replace(/\/+$/, '') === CONSENT_PATH && window.location.search.length > 1) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), search: window.location.search }))
  } catch {
    // без хранилища страница покажет, что запроса нет
  }
}

function pendingSearch(): string | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { at: number; search: string } | null
    return saved && typeof saved.search === 'string' && Date.now() - saved.at < MAX_AGE_MS ? saved.search : null
  } catch {
    return null
  }
}

/** Есть незавершённый запрос: после входа человека нужно вернуть на страницу согласия */
export const hasAssistantRequest = () => pendingSearch() !== null

export function clearAssistantRequest() {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // нечего убирать
  }
}

export interface AssistantRequest {
  clientId: string
  redirectUri: string
  challenge: string
  resource: string
  state: string | null
}

/** Разбирает запрос; null — запроса нет, он устарел или составлен неправильно */
export function readAssistantRequest(): AssistantRequest | null {
  const search = pendingSearch()
  if (!search) return null
  const q = new URLSearchParams(search)
  const keys = [...q.keys()]
  if (new Set(keys).size !== keys.length) return null // повтор параметра — запрос неоднозначен
  const resource = `${window.location.origin}/mcp`
  const asked = q.get('resource')?.replace(/\/$/, '')
  const clientId = q.get('client_id')
  const redirectUri = q.get('redirect_uri')
  const challenge = q.get('code_challenge')
  if (q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256' || !clientId || !redirectUri || !challenge) return null
  if (asked && asked !== resource) return null
  return { clientId, redirectUri, challenge, resource, state: q.get('state') }
}

/** Адрес возврата к помощнику. Вызывать только после того, как база подтвердила redirect_uri. */
export function assistantRedirect(request: AssistantRequest, answer: { code: string } | { error: 'access_denied' }): string {
  const url = new URL(request.redirectUri)
  for (const [k, v] of Object.entries(answer)) url.searchParams.set(k, v)
  if (request.state !== null) url.searchParams.set('state', request.state)
  url.searchParams.set('iss', window.location.origin)
  return url.toString()
}
