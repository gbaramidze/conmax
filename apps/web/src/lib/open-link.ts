/**
 * Открытие ссылок из чужого содержимого (письма): свои адреса — переходом внутри приложения,
 * чужие — в браузере, после предупреждения (components/external-link-dialog.tsx). В установленном приложении (PWA)
 * чужая ссылка не должна открывать новое окно приложения.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Приложение запущено как установленное (PWA), а не во вкладке браузера */
export function isStandaloneApp(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    (navigator as { standalone?: boolean }).standalone === true
  )
}

/**
 * Ссылка ведёт в это же приложение. Кроме точного совпадения адреса считаем своими «локальные» синонимы
 * с тем же портом: письма уведомлений собирают ссылку из APP_URL (например, адрес в сети 192.168…),
 * а приложение может быть открыто по localhost.
 */
export function internalPath(href: string): string | null {
  let url: URL
  try {
    url = new URL(href, window.location.href)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const here = window.location
  const same =
    url.origin === here.origin ||
    (url.port === here.port && (LOOPBACK.has(url.hostname) || isPrivateHost(url.hostname)) && (LOOPBACK.has(here.hostname) || isPrivateHost(here.hostname)))
  if (!same) return null
  // служебные адреса (API Supabase через прокси, файлы из public) — не страницы приложения
  if (/^\/(supabase|pdfjs|email)\//.test(url.pathname)) return null
  return url.pathname + url.search + url.hash
}

function isPrivateHost(host: string): boolean {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
}

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

// ---------------------------------------------------------------------------
// Предупреждение перед чужим сайтом (решение пользователя, 30.12.2026)
// ---------------------------------------------------------------------------
interface Asked {
  open: boolean
  /** после закрытия остаётся: окно ещё гаснет */
  href: string
}
let asked: Asked = { open: false, href: '' }
const watchers = new Set<() => void>()
function setAsked(next: Asked): void {
  asked = next
  watchers.forEach((f) => f())
}

/** О какой ссылке сейчас спрашиваем */
export const externalLink = {
  get: () => asked,
  subscribe: (f: () => void) => {
    watchers.add(f)
    return () => void watchers.delete(f)
  },
  close: () => setAsked({ ...asked, open: false }),
}

/** Открыть чужую ссылку: про сайт сначала спрашиваем, звонок начинаем сразу. */
export function openExternal(href: string): void {
  if (/^https?:/i.test(href)) setAsked({ open: true, href })
  else goExternal(href)
}

/** Кнопки самого приложения «Написать в WhatsApp» и «Открыть в Outlook»: человек знает, куда идёт */
const OWN_BUTTONS = /^(wa\.me|outlook\.(office|office365|live)\.com)$/
/** Файлы приложения (фото, вложения) лежат на адресе Supabase */
const FILES_ORIGIN = new URL(import.meta.env.VITE_SUPABASE_URL ?? '/', window.location.origin).origin

/**
 * Ловит нажатия на чужие ссылки по всей странице: сайт организации, ссылки в документах Word, средняя кнопка и Ctrl.
 * Ссылки, которые место обработало само (письма, доски), сюда не доходят. Возвращает функцию «снять».
 */
export function guardExternalLinks(doc: Document): () => void {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button > 1) return
    const a = (e.target as Element | null)?.closest?.('a[href]')
    if (!a || a.hasAttribute('download')) return
    let url: URL
    try {
      url = new URL(a.getAttribute('href') ?? '', window.location.href)
    } catch {
      return
    }
    if (!/^https?:$/.test(url.protocol) || url.origin === window.location.origin || url.origin === FILES_ORIGIN) return
    if (internalPath(url.href) || OWN_BUTTONS.test(url.hostname)) return
    e.preventDefault()
    openExternal(url.href)
  }
  doc.addEventListener('click', onClick)
  doc.addEventListener('auxclick', onClick)
  return () => {
    doc.removeEventListener('click', onClick)
    doc.removeEventListener('auxclick', onClick)
  }
}

/**
 * Переход на чужой сайт, когда человек уже согласился. На компьютере (Chrome, Edge) клик по ссылке с target=_blank из окна приложения
 * открывает обычную вкладку браузера, а window.open с параметрами или всплывающее окно из iframe —
 * новое окно приложения; поэтому кликаем ссылку в самом документе приложения.
 * На iPhone в установленном приложении ссылка открывается во встроенном просмотре — отдаём её в Safari.
 */
export function goExternal(href: string): void {
  if (isStandaloneApp() && isIOS() && /^https?:\/\//i.test(href)) {
    window.location.href = `x-safari-${href}`
    return
  }
  const a = document.createElement('a')
  a.href = href
  a.target = '_blank'
  a.rel = 'noopener noreferrer nofollow'
  a.style.display = 'none'
  // иначе guardExternalLinks спросит ещё раз
  a.addEventListener('click', (e) => e.stopPropagation())
  document.body.append(a)
  a.click()
  a.remove()
}
