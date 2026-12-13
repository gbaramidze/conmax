import { useQuery } from '@tanstack/react-query'
import { Popover } from 'radix-ui'
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { PersonDetails } from '@/features/mail/person-card'
import { peopleDirectoryQuery } from '@/features/people/api'
import { cn } from '@/lib/utils'

// Карточка человека при наведении на @упоминание (как на почте). Одна обёртка на весь текст: она ловит наведение
// на любой элемент упоминания внутри — узел Tiptap (<span data-type="mention" data-id>) или подсветку в простом
// тексте (<span data-person-id>). На телефоне наведения нет — карточка открывается нажатием на имя.

const SELECTOR = '[data-type="mention"][data-id], [data-person-id]'
const OPEN_DELAY = 350
const CLOSE_DELAY = 150

interface Target {
  id: string
  label: string
}

function mentionEl(e: MouseEvent<HTMLElement>): HTMLElement | null {
  const el = (e.target as HTMLElement).closest?.(SELECTOR) as HTMLElement | null
  return el && e.currentTarget.contains(el) ? el : null
}

function targetOf(el: HTMLElement): Target | null {
  const id = el.dataset.id || el.dataset.personId
  if (!id) return null
  return { id, label: (el.dataset.label || el.textContent || '').replace(/^@/, '').trim() }
}

export function MentionHover({ children, className }: { children: ReactNode; className?: string }) {
  const anchor = useRef<HTMLElement | null>(null)
  const pending = useRef<HTMLElement | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const [target, setTarget] = useState<Target | null>(null)

  const clear = () => {
    window.clearTimeout(timer.current)
    pending.current = null
  }
  const close = () => {
    clear()
    timer.current = window.setTimeout(() => setTarget(null), CLOSE_DELAY)
  }
  const show = (el: HTMLElement) => {
    const t = targetOf(el)
    if (!t) return
    anchor.current = el
    setTarget(t)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])

  return (
    <Popover.Root open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
      <Popover.Anchor virtualRef={anchor} />
      <div
        className={className}
        onMouseOver={(e) => {
          const el = mentionEl(e)
          if (!el) return
          if (el === anchor.current && target) return clear()
          if (el === pending.current) return
          clear()
          pending.current = el
          timer.current = window.setTimeout(() => show(el), OPEN_DELAY)
        }}
        onMouseOut={(e) => {
          const el = mentionEl(e)
          if (!el || el.contains(e.relatedTarget as Node | null)) return
          if (target) close()
          else clear()
        }}
        onClick={(e) => {
          const el = mentionEl(e)
          if (!el) return
          e.stopPropagation()
          clear()
          if (el === anchor.current && target) setTarget(null)
          else show(el)
        }}
      >
        {children}
      </div>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onMouseEnter={clear}
          onMouseLeave={close}
          className={cn(
            'pointer-events-auto z-[60] w-[19rem] max-w-[calc(100vw-1rem)] rounded-xl bg-popover p-4 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
          )}
        >
          {target && <MentionPerson key={target.id} target={target} />}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function MentionPerson({ target }: { target: Target }) {
  const { data: people, isPending } = useQuery(peopleDirectoryQuery)
  const known = people?.find((p) => p.id === target.id)
  return <PersonDetails known={known} name={target.label} isPending={isPending} />
}
