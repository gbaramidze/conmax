// Ссылки и картинки письма в переводе, чистая часть. Модель видит на их месте только метку: [слова](#3), [link3], [image3].
// Адреса идут из письма прямо на сайт (событие refs), поэтому подменить или выдумать адрес модель не может.
import { decode, plainText } from './letters.ts'

/** label — что показать вместо [link3]: видимый в письме адрес, а у ссылки со словами — эти слова */
export interface LinkRef { href: string; label: string }
/** src — https, cid: (картинка внутри письма, сайт догружает её сам) или data:image; href — картинка-ссылка */
export interface ImageRef { src: string; alt: string; width: number | null; href: string | null }
/** missed — в письме есть картинки или ссылки, которые в перевод не попадут */
export interface Refs { links: Record<number, LinkRef>; images: Record<number, ImageRef>; missed: boolean }

const MAX_LINKS = 150
const MAX_IMAGES = 40
const MAX_WORDS = 200
/** Картинка прямо в тексте письма длиннее этого остаётся в оригинале: ответ помощника не должен весить мегабайты */
const MAX_DATA = 300_000

// Знаки из «личной» области Юникода: переживают чистку разметки и не встречаются в письмах
const [OPEN, CLOSE, WORDS, NUMBER, SPACE] = ['\ue000', '\ue001', '\ue002', '\ue003', '\ue004']

const attr = (tag: string, name: string): string => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return decode(m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim()
}
const size = (tag: string, name: 'width' | 'height'): number | null => {
  const px = new RegExp(`(?:^|[;\\s])${name}\\s*:\\s*([\\d.]+)px`, 'i').exec(attr(tag, 'style'))?.[1] ?? /^([\d.]+)(?:px)?$/.exec(attr(tag, name))?.[1]
  return px === undefined ? null : Math.round(Number(px))
}

const URL_LIKE = /^(?:https?:\/\/|www\.)\S+$|^[\w-]+(?:\.[\w-]+)+(?:\/\S*)?$/i
const host = (s: string) => /^(?:https?:\/\/)?(?:www\.)?([^/?#\s]+)/i.exec(s)?.[1].toLowerCase() ?? ''
const short = (s: string) => {
  const own = s.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '')
  return own.length > 60 ? `${own.slice(0, 57)}…` : own
}

/** Письмо → текст с метками и то, что за ними стоит */
export function markedText(body: string, type: string): { text: string; refs: Refs } {
  const refs: Refs = { links: {}, images: {}, missed: false }
  const count = (o: object) => Object.keys(o).length
  const link = (href: string, label: string): number | null => {
    if (count(refs.links) >= MAX_LINKS) {
      refs.missed = true
      return null
    }
    const n = count(refs.links) + 1
    refs.links[n] = { href, label }
    return n
  }

  const image = (tag: string): string => {
    const src = attr(tag, 'src')
    const [width, height] = [size(tag, 'width'), size(tag, 'height')]
    // точка-шпион рассылки и распорка: человек их в письме не видит
    if ((width !== null && width <= 3) || (height !== null && height <= 3)) return ' '
    if (/display\s*:\s*none/i.test(attr(tag, 'style')) || !/^(?:https:\/\/|cid:|data:image\/)/i.test(src)) return ' '
    if (count(refs.images) >= MAX_IMAGES || src.length > MAX_DATA) {
      refs.missed = true
      return ' '
    }
    const n = count(refs.images) + 1
    refs.images[n] = { src, alt: attr(tag, 'alt').slice(0, 200), width, href: null }
    return `${OPEN}i${n}${CLOSE}`
  }

  const anchor = (all: string, inner: string): string => {
    const href = attr(/^<a\b[^>]*>/i.exec(all)![0], 'href')
    if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(href)) return inner
    const pictures = [...inner.matchAll(new RegExp(`${OPEN}i(\\d+)${CLOSE}`, 'g'))]
    for (const p of pictures) refs.images[Number(p[1])].href = href
    const lines = inner
      .replace(new RegExp(`${OPEN}i\\d+${CLOSE}`, 'g'), ' ')
      .replace(/<br\s*\/?>|<\/?(?:p|div|tr|table|li|ul|ol|h[1-6]|blockquote)\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => decode(s).trim())
    const before = pictures.map((p) => p[0]).join(' ')
    if (lines.length === 0) return before
    // ссылкой становится первая строка: плитка рассылки — это картинка, заголовок и абзац под ним
    const words = decode(lines[0]).replace(/\s+/g, ' ').trim()
    const mark = () => {
      if (/^mailto:/i.test(href) && words.includes('@')) return lines[0] // адрес почты сайт сделает ссылкой сам
      const address = URL_LIKE.test(words)
      // ссылка на весь абзац: слова остаются текстом, а за ними — адрес
      const whole = words.length > MAX_WORDS
      // виден один адрес, а ведёт ссылка на другой — показываем настоящий
      const n = link(href, address ? short(host(words) === host(href) ? words : href) : whole ? short(href) : words)
      if (n === null) return lines[0]
      if (whole) return `${lines[0]} ${OPEN}l${n}${CLOSE}`
      return address || !/\p{L}/u.test(words) ? `${OPEN}l${n}${CLOSE}` : `${WORDS}${lines[0]}${NUMBER}${n}${CLOSE}`
    }
    return [before && `${before}${lines.length > 1 ? '<br>' : ' '}`, mark(), ...lines.slice(1).map((s) => `<br>${s}`)].join('')
  }

  const text = plainText(body.replace(/[\ue000-\ue004]/g, ''), type, {
    html: (s) =>
      s
        .replace(/<img\b[^>]*>/gi, image)
        .replace(/<a\b[^>]*>([\s\S]*?)<\/a\s*>/gi, anchor)
        // после картинки начинается новый абзац
        .replace(new RegExp(`(${OPEN}i\\d+${CLOSE})\\s*(?=<(?:p|div|table|h[1-6]|ul|ol|blockquote)\\b)`, 'gi'), '$1<br>'),
    url: (raw) => {
      const own = raw.replace(/^<|>$/g, '')
      const tail = /[.,;:!?)\]]+$/.exec(own)?.[0] ?? ''
      const href = own.slice(0, own.length - tail.length)
      const n = link(href, short(href))
      return `${n === null ? '[link]' : `${OPEN}l${n}${CLOSE}`}${tail}`
    },
  })
  return {
    refs,
    text: text
      .replace(new RegExp(`${WORDS}([^${NUMBER}]*)${NUMBER}(\\d+)${CLOSE}`, 'g'), (_, words: string, n: string) => {
        const own = words.replace(new RegExp(`${OPEN}l(\\d+)${CLOSE}`, 'g'), (_all, k: string) => refs.links[Number(k)].label).replace(/\[/g, '(').replace(/\]/g, ')').trim()
        // пробелы внутри ссылки спрятаны, чтобы длинный абзац не разрезали посреди неё
        return `[${own.replace(/\s+/g, SPACE)}](#${n})`
      })
      .replace(new RegExp(`${OPEN}l(\\d+)${CLOSE}`, 'g'), '[link$1]')
      .replace(new RegExp(`${OPEN}i(\\d+)${CLOSE}`, 'g'), '[image$1]'),
  }
}

/** Кусок письма для модели: пробелы внутри ссылок на месте */
export const readable = (s: string): string => s.replaceAll(SPACE, ' ')

/** Текст без меток: язык, числа и термины сверяются по нему */
export const bare = (s: string): string => readable(s).replace(/\[([^[\]\n]*)\]\(#\d+\)/g, '$1').replace(/\[(?:link|image)\d*\]/g, ' ')

const marks = (s: string): string[] => [...s.matchAll(/\]\(#(\d+)\)|\[(link|image)(\d+)\]/g)].map((m) => (m[1] ? `link${m[1]}` : `${m[2]}${m[3]}`))

/** Что сказать модели о метках этого куска; пусто — меток нет */
export function markRules(source: string): string {
  const own = [...new Set(source.match(/\[(?:link|image)\d+\]/g) ?? [])]
  const worded = /\]\(#(\d+)\)/.exec(source)
  return [
    own.length > 0 && `Copy these marks unchanged, each in its place: ${own.join(', ')}.`,
    worded && `A link looks like [words](#${worded[1]}): translate the words, keep the brackets and the number.`,
  ].filter(Boolean).join(' ')
}

/** Модель пишет метки чуть иначе: «[words] (#1)», «[words](1)», «[ссылка 1]» */
export const tidyMarks = (s: string): string =>
  s
    .replace(/\]\s?\(\s*#?\s*(\d+)\s*\)/g, '](#$1)')
    .replace(/\[\s*(?:link|ссылка|ბმული)\s*(\d+)\s*\]/gi, '[link$1]')
    .replace(/\[\s*(?:image|img|изображение|картинка|рисунок|სურათი|გამოსახულება)\s*(\d+)\s*\]/gi, '[image$1]')

/** Сколько символов уже не изменится: метка, которая ещё пишется, ждёт своего конца */
export const settled = (s: string): number => /\[[^[\]\n]{0,300}(?:\]\s?(?:\([^)\n]{0,8})?)?$/.exec(s)?.index ?? s.length

/** Метки, которые модель потеряла: они встают в конец куска */
export function lostMarks(source: string, translated: string): string {
  const kept = marks(translated)
  return [...new Set(marks(source))].filter((m) => !kept.includes(m)).map((m) => ` [${m}]`).join('')
}

/** Ссылки и картинки одних только этих кусков */
export function refsOf(refs: Refs, text: string): Refs {
  const own = new Set(marks(text))
  const pick = <T>(all: Record<number, T>, kind: string) => Object.fromEntries(Object.entries(all).filter(([n]) => own.has(`${kind}${n}`))) as Record<number, T>
  return { links: pick(refs.links, 'link'), images: pick(refs.images, 'image'), missed: refs.missed }
}
