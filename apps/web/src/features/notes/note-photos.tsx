import { tr } from '@/lib/tr'
import { useQuery } from '@tanstack/react-query'
import { Images } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatBytes, signedUrlQuery } from '@/features/activity/api'
import { ImageViewer, type ViewerCaption } from '@/features/activity/image-viewer'
import { generateThumb, thumbUrlQuery } from '@/features/documents/thumbs'
import type { NoteFile } from '@/features/notes/api'
import { cn } from '@/lib/utils'

/** Элемент попал (или вот-вот попадёт) на экран. Один раз: дальше уже не следим. */
function useNearScreen<T extends Element>(rootMargin = '300px') {
  const ref = useRef<T>(null)
  // без IntersectionObserver (очень старый браузер) просто грузим сразу
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const el = ref.current
    if (!el || near) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true)
          io.disconnect()
        }
      },
      { rootMargin },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [near, rootMargin])
  return [ref, near] as const
}

/**
 * Фото заметки в миниатюре. Ссылку на файл просим, только когда плитка подъехала к экрану: на странице сотни заметок,
 * и раньше все фото запрашивались сразу. Берём уменьшенную копию `.thumb.jpg` (как у документов); если её ещё нет —
 * показываем оригинал и в фоне рисуем копию, чтобы в следующий раз грузилось быстро.
 */
function LazyPhoto({ file }: { file: NoteFile }) {
  const [ref, near] = useNearScreen<HTMLSpanElement>()
  const [loaded, setLoaded] = useState(false)
  const hasThumb = file.meta?.thumb === true
  const thumb = useQuery(thumbUrlQuery(file.storage_key, near && hasThumb))
  const useOriginal = near && (!hasThumb || thumb.isError)
  const original = useQuery({ ...signedUrlQuery(file.storage_key), enabled: useOriginal })
  const url = hasThumb && !thumb.isError ? thumb.data : original.data

  useEffect(() => {
    if (near && !hasThumb) void generateThumb({ fileId: file.id, storageKey: file.storage_key, mime: file.mime })
  }, [near, hasThumb, file.id, file.storage_key, file.mime])

  return (
    <span ref={ref} className="absolute inset-0 block bg-muted">
      {url && (
        <img
          src={url}
          alt={file.name}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          className={cn('size-full object-cover transition-opacity duration-200 motion-reduce:transition-none', loaded ? 'opacity-100' : 'opacity-0')}
        />
      )}
      {!loaded && <span aria-hidden className="absolute inset-0 animate-pulse bg-muted motion-reduce:animate-none" />}
    </span>
  )
}

function Tile({ file, onClick, className, children, label }: { file: NoteFile; onClick: () => void; className?: string; children?: ReactNode; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label ?? `${file.name} · ${formatBytes(file.size_bytes)}`}
      aria-label={label ?? file.name}
      className={cn('relative block overflow-hidden rounded-lg border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
    >
      <LazyPhoto file={file} />
      {children}
    </button>
  )
}

/**
 * Фото заметки ограниченным числом плиток: высота карточки не зависит от того, 2 фото или 30.
 * Последняя плитка при избытке показывает «+N» и открывает галерею со всеми фото; остальные — сразу просмотр на весь экран.
 * `compact` — маленькие квадраты для вида списком.
 */
export function NotePhotoStrip({ photos, caption, max = 4, compact = false }: { photos: NoteFile[]; caption?: ViewerCaption; max?: number; compact?: boolean }) {
  const [viewing, setViewing] = useState<number | null>(null)
  const [gallery, setGallery] = useState(false)
  if (photos.length === 0) return null
  const visible = photos.slice(0, max)
  const rest = photos.length - visible.length

  return (
    <>
      <ul className={cn(compact ? 'flex gap-1.5' : 'grid gap-2', !compact && (max === 4 ? 'grid-cols-4' : 'grid-cols-3'))}>
        {visible.map((f, i) => {
          const more = rest > 0 && i === visible.length - 1
          return (
            <li key={f.id} className={compact ? 'shrink-0' : 'min-w-0'}>
              <Tile
                file={f}
                onClick={() => (more ? setGallery(true) : setViewing(i))}
                label={more ? tr('Все фото заметки: {{n}}', { n: photos.length }) : undefined}
                className={compact ? 'size-12' : 'aspect-square w-full'}
              >
                {more && (
                  <span className={cn('absolute inset-0 flex items-center justify-center bg-black/55 font-semibold tabular-nums text-white', compact ? 'text-sm' : 'text-xl')}>+{rest}</span>
                )}
              </Tile>
            </li>
          )
        })}
      </ul>
      {viewing !== null && <ImageViewer files={photos} start={viewing} caption={caption} onClose={() => setViewing(null)} />}
      {gallery && <NoteGallery photos={photos} caption={caption} onClose={() => setGallery(false)} />}
    </>
  )
}

/** Все фото заметки сеткой; нажатие открывает просмотр на весь экран с листанием. */
export function NoteGallery({ photos, caption, onClose }: { photos: NoteFile[]; caption?: ViewerCaption; onClose: () => void }) {
  const [viewing, setViewing] = useState<number | null>(null)
  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="flex max-h-[90svh] flex-col gap-4 sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Images className="size-5" aria-hidden />
              {tr('Фото заметки')}
              <span className="font-normal tabular-nums text-muted-foreground">{photos.length}</span>
            </DialogTitle>
            <DialogDescription>{caption?.title ?? tr('Нажмите на фото, чтобы открыть его на весь экран.')}</DialogDescription>
          </DialogHeader>
          <ul className="-mx-1 grid min-h-0 grid-cols-3 gap-2 overflow-y-auto px-1 pb-1 sm:grid-cols-4 md:grid-cols-5">
            {photos.map((f, i) => (
              <li key={f.id} className="min-w-0">
                <Tile file={f} onClick={() => setViewing(i)} className="aspect-square w-full" />
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
      {viewing !== null && <ImageViewer files={photos} start={viewing} caption={caption} onClose={() => setViewing(null)} />}
    </>
  )
}
