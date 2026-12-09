import { tr } from '@/lib/tr'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { LocationPicker } from '@/features/locations/location-picker'
import { noteEditLeftMs, setNoteLocation, updateNoteText } from '@/features/notes/api'

/**
 * Сколько минут автор ещё может править заметку (округлено вверх), или null — править нельзя.
 * Сама перерисовывает компонент раз в минуту и в момент, когда час истёк: кнопка исчезает без перезагрузки.
 */
export function useNoteEditMinutes(createdAt: string, isAuthor: boolean): number | null {
  const [now, setNow] = useState(() => Date.now())
  const left = isAuthor ? noteEditLeftMs(createdAt, now) : 0
  useEffect(() => {
    if (left <= 0) return
    const id = window.setTimeout(() => setNow(Date.now()), Math.min(left, 60_000))
    return () => window.clearTimeout(id)
  }, [left])
  return left > 0 ? Math.ceil(left / 60_000) : null
}

/** Правка заметки автором в первый час: текст и место. Фото не меняются; адресата меняют в карточке заметки. */
export function EditNoteDialog({
  commentId,
  projectId,
  initialText,
  initialLocation,
  hasPoint,
  hasPhotos,
  minutesLeft,
  onClose,
}: {
  commentId: string
  projectId: string
  initialText: string
  initialLocation: string
  hasPoint: boolean
  hasPhotos: boolean
  minutesLeft: number | null
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [text, setText] = useState(initialText)
  const [location, setLocation] = useState(initialLocation)
  const empty = text.trim().length === 0
  const textChanged = text.trim() !== initialText.trim()
  const moved = location !== initialLocation
  const changed = textChanged || moved

  const save = useMutation({
    mutationFn: async () => {
      if (textChanged) await updateNoteText(commentId, text)
      if (moved) await setNoteLocation(commentId, location)
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['notes', projectId] })
      await queryClient.invalidateQueries({ queryKey: ['activity'] })
      toast.success(tr('Заметка изменена'))
      onClose()
    },
    onError: (e) =>
      toast.error(
        e instanceof Error && e.message.includes('edit window')
          ? tr('Час на правку прошёл — заметку уже не изменить. Допишите уточнение в обсуждении.')
          : tr('Не удалось сохранить заметку. Текст остался в поле — попробуйте ещё раз.'),
      ),
  })

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{tr('Изменить заметку')}</DialogTitle>
          <DialogDescription>
            {minutesLeft !== null
              ? tr('Текст и место можно поправить в течение часа после создания. Осталось {{n}} мин.', { n: minutesLeft })
              : tr('Час на правку прошёл.')}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Label>{tr('Где')}</Label>
          <LocationPicker projectId={projectId} value={location} onChange={setLocation} />
          {moved && hasPoint && <p className="text-sm text-muted-foreground">{tr('Точка на схеме прежнего места будет снята.')}</p>}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="edit-note-text">{tr('Текст заметки')}</Label>
          <Textarea
            id="edit-note-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && changed && (!empty || hasPhotos)) save.mutate()
            }}
            rows={5}
            className="text-base md:text-sm"
          />
          {empty && !hasPhotos && <p className="text-sm text-destructive">{tr('Заметка без фото не может быть пустой.')}</p>}
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>
            {tr('Отмена')}
          </Button>
          <Button disabled={!changed || (empty && !hasPhotos) || minutesLeft === null || save.isPending} onClick={() => save.mutate()} title="Ctrl+Enter">
            {tr('Сохранить')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
