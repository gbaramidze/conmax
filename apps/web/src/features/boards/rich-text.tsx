import Mention from '@tiptap/extension-mention'
import Placeholder from '@tiptap/extension-placeholder'
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useRouter } from '@tanstack/react-router'
import { useMemo, useRef, type MouseEvent, type ReactNode } from 'react'
import { EDITOR_CLASS } from '@/features/activity/comment-editor'
import { createMentionSuggestion, type MentionUser } from '@/features/activity/mention-suggestion'
import { MentionText } from '@/features/boards/mention-textarea'
import type { BoardPerson } from '@/features/boards/people'
import { MentionHover } from '@/features/people/mention-hover'
import { Toolbar } from '@/features/tasks/description-editor'
import { openMailto } from '@/features/mail/mailto'
import { internalPath, openExternal } from '@/lib/open-link'
import { cn } from '@/lib/utils'

// Форматированный текст досок (описание карточки, комментарии): визуальный редактор Tiptap с панелью форматирования
// и @упоминаниями. Хранится документ редактора (description_doc / body_doc) и рядом простой текст — по нему сервер
// ищет упоминания «@Имя Фамилия» и собирает уведомления. Старые записи без документа показываются простым текстом,
// в котором адреса тоже становятся ссылками. Ссылки открываются по нажатию: свои страницы — внутри приложения,
// чужие — в браузере; в редакторе нажатие по ссылке её не открывает (чтобы можно было править текст).

const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"'«»]+)/gi

export interface RichValue {
  doc: JSONContent | null
  text: string
}

/** Документ без текста: null или одни пустые абзацы. */
export function isEmptyDoc(doc: unknown): boolean {
  const d = doc as JSONContent | null | undefined
  if (!d || !Array.isArray(d.content)) return true
  return d.content.every((n) => n.type === 'paragraph' && !(n.content && n.content.length > 0))
}

/** Строка простого текста — узлы документа: адреса становятся ссылками */
function lineNodes(line: string): JSONContent[] {
  return line.split(URL_RE).flatMap((part, i): JSONContent[] => {
    if (!part) return []
    if (i % 2 === 0) return [{ type: 'text', text: part }]
    const m = /^(.*?)([.,;:!?)\]]*)$/.exec(part)!
    const href = /^www\./i.test(m[1]) ? `https://${m[1]}` : m[1]
    return [{ type: 'text', text: m[1], marks: [{ type: 'link', attrs: { href } }] }, ...(m[2] ? [{ type: 'text', text: m[2] }] : [])]
  })
}

/** Простой текст из старой записи — документ редактора: строка = абзац. */
function textToDoc(text: string): JSONContent | undefined {
  if (!text.trim()) return undefined
  return {
    type: 'doc',
    content: text.split('\n').map((line) => (line ? { type: 'paragraph', content: lineNodes(line) } : { type: 'paragraph' })),
  }
}

/** Значение редактора: документ и простой текст (упоминания — «@Имя Фамилия»). */
export function editorValue(editor: Editor): RichValue {
  if (editor.isEmpty) return { doc: null, text: '' }
  return { doc: editor.getJSON(), text: editor.getText({ blockSeparator: '\n' }).trim() }
}

const LINK_OPTIONS = {
  openOnClick: false,
  autolink: true,
  linkOnPaste: true,
  defaultProtocol: 'https',
  HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
} as const

/** Открыть ссылку из текста: своя страница — переходом в приложении, чужая — в браузере; прочие схемы не открываем. */
function useOpenLink() {
  const router = useRouter()
  return (href: string) => {
    const inner = internalPath(href)
    if (inner) {
      router.history.push(inner)
      return
    }
    if (/^mailto:/i.test(href)) openMailto(href)
    else if (/^(https?:|tel:)/i.test(href)) openExternal(href)
  }
}

/** Нажатие по ссылке внутри показанного текста */
function useLinkClick() {
  const open = useOpenLink()
  return (e: MouseEvent<HTMLElement>) => {
    const a = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null
    if (!a || !e.currentTarget.contains(a)) return
    e.preventDefault()
    e.stopPropagation()
    open(a.getAttribute('href') ?? '')
  }
}

// ---------------------------------------------------------------------------
// Просмотр
// ---------------------------------------------------------------------------
const viewExtensions = [StarterKit.configure({ link: LINK_OPTIONS }), Mention.configure({ HTMLAttributes: { class: 'mention' } })]

/** Текст для чтения: документ редактора или (старые записи) простой текст с подсвеченными упоминаниями и ссылками. */
export function RichView({ doc, text, people, className }: { doc: unknown; text: string; people: BoardPerson[]; className?: string }) {
  const onClick = useLinkClick()
  return (
    <MentionHover className={cn('break-words text-sm leading-6', className)}>
      <div onClick={onClick}>
        {doc && !isEmptyDoc(doc) ? <DocView doc={doc as JSONContent} /> : <div className="whitespace-pre-wrap"><LinkifiedText text={text} people={people} /></div>}
      </div>
    </MentionHover>
  )
}

function DocView({ doc }: { doc: JSONContent }) {
  const editor = useEditor(
    {
      extensions: viewExtensions,
      content: doc,
      editable: false,
      editorProps: { attributes: { class: `${EDITOR_CLASS} [&_a]:cursor-pointer [&_a]:text-primary` } },
    },
    [doc],
  )
  return <EditorContent editor={editor} />
}

/** Простой текст: адреса — ссылками, «@Имя» — подсветкой. */
export function LinkifiedText({ text, people }: { text: string; people: BoardPerson[] }): ReactNode {
  const parts = text.split(URL_RE)
  if (parts.length === 1) return <MentionText text={text} people={people} />
  return parts.map((part, i) => {
    if (i % 2 === 0) return part ? <MentionText key={i} text={part} people={people} /> : null
    // точка или скобка в конце обычно относится к предложению, а не к адресу
    const m = /^(.*?)([.,;:!?)\]]*)$/.exec(part)!
    const url = m[1]
    const href = /^www\./i.test(url) ? `https://${url}` : url
    return (
      <span key={i}>
        <a href={href} className="cursor-pointer text-primary underline underline-offset-2 [overflow-wrap:anywhere]">
          {url}
        </a>
        {m[2]}
      </span>
    )
  })
}

// ---------------------------------------------------------------------------
// Редактор
// ---------------------------------------------------------------------------
export function RichEditor({
  doc,
  text,
  people,
  placeholder,
  ariaLabel,
  id,
  autofocus,
  minHeight = 'min-h-28',
  onChange,
  onSubmit,
  onCancel,
  onFocus,
  onBlur,
  editorRef,
}: {
  /** Исходный документ; нет — берётся простой текст `text` */
  doc?: unknown
  text?: string
  /** Кого можно упомянуть */
  people: BoardPerson[]
  placeholder: string
  ariaLabel: string
  id?: string
  autofocus?: boolean
  minHeight?: string
  onChange?: (v: RichValue) => void
  /** Ctrl/⌘+Enter */
  onSubmit?: () => void
  /** Esc */
  onCancel?: () => void
  onFocus?: () => void
  onBlur?: () => void
  editorRef?: (e: Editor | null) => void
}) {
  const peopleRef = useRef<MentionUser[]>([])
  peopleRef.current = people.map((p) => ({ id: p.id, label: p.full_name }))
  const suggestOpen = useRef(false)
  const cb = useRef({ onChange, onSubmit, onCancel, onFocus, onBlur })
  cb.current = { onChange, onSubmit, onCancel, onFocus, onBlur }

  const extensions = useMemo(
    () => [
      StarterKit.configure({ link: LINK_OPTIONS }),
      Placeholder.configure({ placeholder }),
      Mention.configure({ HTMLAttributes: { class: 'mention' }, suggestion: createMentionSuggestion(() => peopleRef.current) }),
    ],
    [placeholder],
  )

  const editor = useEditor({
    extensions,
    content: doc && !isEmptyDoc(doc) ? (doc as JSONContent) : textToDoc(text ?? ''),
    autofocus: autofocus ? 'end' : false,
    editorProps: {
      attributes: {
        class: `${EDITOR_CLASS} ${minHeight} max-h-[60vh] overflow-y-auto rounded-b-lg border border-t-0 bg-background px-3 py-2 text-base leading-6 outline-none focus-visible:ring-2 focus-visible:ring-primary md:text-sm [&_a]:text-primary`,
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': ariaLabel,
        ...(id ? { id } : {}),
      },
      handleKeyDown: (_view, event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && cb.current.onSubmit) {
          cb.current.onSubmit()
          return true
        }
        return false
      },
    },
    onCreate: ({ editor: e }) => editorRef?.(e),
    onDestroy: () => editorRef?.(null),
    onUpdate: ({ editor: e }) => cb.current.onChange?.(editorValue(e)),
    onFocus: () => cb.current.onFocus?.(),
    onBlur: () => cb.current.onBlur?.(),
  })

  return (
    <div
      className="flex flex-col"
      // Esc отменяет правку, но если открыта подсказка упоминаний — закрывает только её. Смотрим до того, как редактор
      // обработает клавишу (фаза захвата): после неё подсказки уже нет. defaultPrevented не годится — его ставит окно карточки
      onKeyDownCapture={(e) => {
        if (e.key === 'Escape') suggestOpen.current = !!document.querySelector('.mention-suggest')
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && onCancel && !suggestOpen.current) onCancel()
      }}
    >
      <Toolbar editor={editor} />
      <EditorContent editor={editor} />
    </div>
  )
}
