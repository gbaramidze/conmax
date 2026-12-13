import { useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { accountCanSend, mailAccountQuery } from '@/features/mail/api'

// Ссылки mailto: по всему приложению (письма, карточки людей, справочник, организации, тексты задач и досок).
// Если почта Outlook подключена с правом отправки — открываем наше окно нового письма (/mail?mailto=…) с адресатами,
// копией, темой и текстом из ссылки. Если нет — как раньше, системная почтовая программа.
// Клики по обычным ссылкам ловит один обработчик на документе; места, которые обрабатывают клик сами (тело письма
// в iframe — до документа клик не доходит; тексты досок), вызывают openMailto.

export interface MailtoParts {
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
}

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/

const decode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
const addresses = (s: string) =>
  decode(s)
    .split(/[,;]/)
    .map((a) => a.trim())
    .filter((a) => EMAIL_RE.test(a))

/** Разбор mailto:кому?cc=…&bcc=…&subject=…&body=… (RFC 6068). Не mailto — null. */
export function parseMailto(href: string): MailtoParts | null {
  if (!/^mailto:/i.test(href)) return null
  const rest = href.slice('mailto:'.length)
  const q = rest.indexOf('?')
  const parts: MailtoParts = { to: addresses(q < 0 ? rest : rest.slice(0, q)), cc: [], bcc: [], subject: '', body: '' }
  if (q >= 0) {
    for (const pair of rest.slice(q + 1).split('&')) {
      const eq = pair.indexOf('=')
      const key = (eq < 0 ? pair : pair.slice(0, eq)).toLowerCase()
      const value = eq < 0 ? '' : pair.slice(eq + 1)
      if (key === 'to') parts.to.push(...addresses(value))
      else if (key === 'cc') parts.cc.push(...addresses(value))
      else if (key === 'bcc') parts.bcc.push(...addresses(value))
      else if (key === 'subject') parts.subject = decode(value)
      else if (key === 'body') parts.body = decode(value)
    }
  }
  return parts
}

let handler: ((href: string) => boolean) | null = null

/** Открыть mailto: у нас, если почта подключена, иначе — системной почтовой программой. */
export function openMailto(href: string) {
  if (handler?.(href)) return
  // без нового пустого окна: почтовая программа откроется поверх
  window.location.href = href
}

/** Один раз в оболочке приложения: перехват mailto: по всему приложению. */
export function useMailtoLinks() {
  const router = useRouter()
  const { data: account } = useQuery({ ...mailAccountQuery, retry: false })
  const canSend = useRef(false)
  useEffect(() => {
    canSend.current = accountCanSend(account)
  }, [account])

  useEffect(() => {
    handler = (href) => {
      if (!canSend.current || !parseMailto(href)) return false
      void router.navigate({ to: '/mail', search: { mailto: href } })
      return true
    }
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]')
      const href = a?.getAttribute('href') ?? ''
      if (!/^mailto:/i.test(href)) return
      e.preventDefault()
      openMailto(href)
    }
    document.addEventListener('click', onClick)
    return () => {
      document.removeEventListener('click', onClick)
      handler = null
    }
  }, [router])
}
