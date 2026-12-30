import { useQuery } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { assistantStatusQuery } from '@/features/assistant/chat/api'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

/** Чья модель отвечает: своя (own) или Google. google_free — без оплаты: такие тексты Google использует для своих продуктов */
export const useModel = () => useQuery({ ...assistantStatusQuery, enabled: false }).data

/** Предупреждение до первого нажатия: в пробном режиме рабочим письмам здесь не место. Со своей моделью и с оплаченным Google его нет */
export function FreeWarning({ className }: { className?: string }) {
  if (useModel()?.terms !== 'google_free') return null
  return (
    <p className={cn('flex items-start gap-1.5 text-xs leading-snug text-amber-800 dark:text-amber-300', className)}>
      <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
      {tr('Пробный режим: тексты уходят в Google, их могут прочитать его сотрудники. Не используйте для рабочих писем и договоров.')}
    </p>
  )
}

/** Под ответом: кто обработал текст */
export function ReadBy({ className }: { className?: string }) {
  if (!useModel()?.terms.startsWith('google')) return null
  return <p className={cn('text-xs text-muted-foreground', className)}>{tr('Текст обработал Google Gemini.')}</p>
}
