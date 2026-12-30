import { useQuery } from '@tanstack/react-query'
import { Fragment, type ReactNode } from 'react'
import { mailInlineImagesQuery } from '@/features/mail/api'
import { LinkedText, MailLink } from '@/features/mail/mail-body'
import type { LanguageCode } from '@/lib/i18n'

/**
 * Перевод письма на странице: таблицы, ссылки и картинки на своих местах. Помощник присылает текст с метками —
 * [слова](#3), [link3], [image3] — и отдельно, что за ними стоит (refs.ts в функции assistant). Адреса взяты из самого письма.
 */
export interface Refs {
  links: Record<number, { href: string; label: string }>
  images: Record<number, { src: string; alt: string; width: number | null; href: string | null }>
  /** часть картинок или ссылок осталась только в оригинале */
  missed: boolean
}

/** Таблицы письма приходят строками «ячейка | ячейка»: две такие строки подряд снова становятся таблицей */
function blocksOf(text: string): (string | string[][])[] {
  const out: (string | string[][])[] = []
  for (const line of text.split('\n')) {
    const last = out.at(-1)
    if (/\S \| \S/.test(line)) {
      // пробел впереди: строка с пустой первой ячейкой начинается с «| »
      const cells = ` ${line}`.split(' | ').map((c) => c.trim())
      if (Array.isArray(last)) last.push(cells)
      else out.push([cells])
    } else if (typeof last === 'string') out[out.length - 1] = `${last}\n${line}`
    else out.push(line)
  }
  return out.map((b) => (Array.isArray(b) && b.length === 1 ? b[0].join(' | ') : b))
}

const MARK = /\[([^[\]\n]+)\]\(#(\d+)\)|\[(link|image)(\d+)\]/g

function Picture({ image, inline }: { image: Refs['images'][number]; inline: Record<string, string> | undefined }) {
  const src = /^cid:/i.test(image.src) ? inline?.[image.src.slice(4).toLowerCase()] : image.src
  if (!src) return null
  // логотипы рисуют для белого листа: в тёмной теме чёрные буквы пропали бы
  const img = (
    <img src={src} alt={image.alt} width={image.width ?? undefined} referrerPolicy="no-referrer" className="my-1 inline-block h-auto max-w-full align-middle dark:rounded-sm dark:bg-white" onError={(e) => (e.currentTarget.hidden = true)} />
  )
  return image.href ? <MailLink href={image.href}>{img}</MailLink> : img
}

function Marked({ text, refs, inline }: { text: string; refs: Refs | null; inline: Record<string, string> | undefined }) {
  if (!refs) return <LinkedText text={text} />
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(MARK)) {
    const at = m.index
    if (at > last) out.push(<LinkedText text={text.slice(last, at)} />)
    last = at + m[0].length
    const link = refs.links[Number(m[2] ?? m[4])]
    const image = m[3] === 'image' ? refs.images[Number(m[4])] : undefined
    // метки, за которой ничего нет, человек не видит: остаются только слова
    if (image) out.push(<Picture image={image} inline={inline} />)
    else if (m[3] !== 'image' && link) out.push(<MailLink href={link.href}>{m[1] ?? link.label}</MailLink>)
    else if (m[1]) out.push(m[1])
  }
  if (last < text.length) out.push(<LinkedText text={text.slice(last)} />)
  return out.map((part, i) => <Fragment key={i}>{part}</Fragment>)
}

export function TranslatedText({ messageId, text, refs, lang }: { messageId: string; text: string; refs: Refs | null; lang: LanguageCode }) {
  // те же картинки уже загрузил оригинал письма: второй раз почту не спрашиваем
  const hasCid = !!refs && Object.values(refs.images).some((i) => /^cid:/i.test(i.src))
  const { data: inline } = useQuery({ ...mailInlineImagesQuery(messageId), enabled: hasCid })
  return (
    <div lang={lang} className="flex flex-col gap-3 px-5 py-4 text-sm leading-relaxed">
      {blocksOf(text).map((b, i) =>
        typeof b === 'string' ? (
          b.trim() && (
            <p key={i} className="whitespace-pre-wrap break-words">
              <Marked text={b.replace(/^\n+|\n+$/g, '')} refs={refs} inline={inline} />
            </p>
          )
        ) : (
          <div key={i} className="max-w-full overflow-x-auto">
            <table className="border-collapse text-left">
              <tbody>
                {b.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => (
                      <td key={c} className="border px-2 py-1 align-top">
                        <Marked text={cell} refs={refs} inline={inline} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ),
      )}
    </div>
  )
}
