import { Loader2, RotateCcw, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { box } from '@/features/assistant/chat/cards'
import type { Stage } from '@/features/assistant/chat/store'
import { ReadBy } from '@/features/assistant/chat/terms'
import { ERRORS, stageText } from '@/features/assistant/chat/texts'
import { LetterError } from '@/features/assistant/follow'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

/** Части блока с ответом помощника внутри письма */

export function Switch<T extends string | boolean>({ label, value, options, onChange }: { label: string; value: T | null; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full flex-wrap rounded-md border bg-background p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'min-h-7 rounded px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-9 max-sm:px-3',
            value === o.value ? 'bg-foreground font-medium text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Block({ title, control, onClose, children }: { title: string; control?: ReactNode; onClose: () => void; children: ReactNode }) {
  return (
    <section aria-label={title} className={cn(box, '@container')}>
      <div className="flex items-center gap-2 border-b bg-muted/50 py-1 pl-3 pr-1">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="text-sm font-semibold">{title}</h3>
          {control}
        </div>
        <Button type="button" size="icon-sm" variant="ghost" className="shrink-0 self-start" onClick={onClose} aria-label={tr('Закрыть')} title={tr('Закрыть')}>
          <X />
        </Button>
      </div>
      {children}
      <ReadBy className="border-t px-3 py-1.5" />
    </section>
  )
}

export const Working = ({ stage }: { stage: Stage }) => (
  <p role="status" className="flex items-center gap-2 px-3 py-2.5 text-sm text-muted-foreground">
    <Loader2 className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
    {stageText(stage)}
  </p>
)

export function Failed({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const code = error instanceof LetterError ? error.code : 'failed'
  return (
    <div className="flex flex-col items-start gap-2 px-3 py-2.5">
      <p role="alert" className="text-sm leading-relaxed">{ERRORS[code]}</p>
      {code !== 'denied' && code !== 'signed_out' && code !== 'mail_missing' && (
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          <RotateCcw />
          {tr('Повторить')}
        </Button>
      )}
    </div>
  )
}

export const Foot = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-3 border-t py-1 pl-3 pr-1.5 text-xs text-muted-foreground">{children}</div>
)
