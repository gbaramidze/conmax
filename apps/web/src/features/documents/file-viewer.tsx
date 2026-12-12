import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, ExternalLink, Loader2, Printer, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { FileTypeIcon } from '@/components/file-type-icon'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { FILES_BUCKET, formatBytes, openFile, signedUrlQuery } from '@/features/activity/api'
import { DwgViewer } from '@/features/documents/dwg-viewer'
import { fileLook } from '@/features/documents/file-look'
import { OfficeViewer, officePrintHtml } from '@/features/documents/office-viewer'
import { PdfView } from '@/features/mail/attachment-viewer'
import { supabase } from '@/lib/supabase'
import { printHtml, printImage, printPdf } from '@/lib/print-file'
import { tr } from '@/lib/tr'

/**
 * Просмотр файлов из хранилища прямо в приложении, а не в новой вкладке: фото, PDF (тот же просмотрщик, что у почты),
 * Word, Excel, CSV и текст, видео и звук, DWG/DXF (если включён просмотр чертежей). Стрелки и клавиши ← → листают
 * файлы того же списка; «Печать», «Скачать» и «Открыть в новой вкладке» — сверху. Остальное — только скачать.
 */

export interface ViewerItem {
  id: string
  name: string
  mime: string
  size_bytes: number
  storage_key: string
}

async function fetchBlob(storageKey: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from(FILES_BUCKET).download(storageKey)
  if (error || !data) throw error ?? new Error('no file')
  return data
}

async function download(f: ViewerItem) {
  const { data, error } = await supabase.storage.from(FILES_BUCKET).createSignedUrl(f.storage_key, 60, { download: f.name })
  if (error || !data) throw error ?? new Error('no url')
  window.location.assign(data.signedUrl)
}

export function FileViewer({ files, start, onClose }: { files: ViewerItem[]; start: string; onClose: () => void }) {
  const list = useMemo(() => files.filter((f) => fileLook(f)), [files])
  const [index, setIndex] = useState(() => Math.max(0, list.findIndex((f) => f.id === start)))
  const file = list[index]
  const look = file ? fileLook(file) : null
  const go = (d: number) => setIndex((i) => (i + d + list.length) % list.length)
  // PDF и печать работают с самим файлом; остальное просмотрщики берут по ссылке или ключу
  const needBlob = look?.kind === 'pdf'
  const blobQ = useQuery({
    queryKey: ['storage-blob', file?.storage_key],
    queryFn: () => fetchBlob(file!.storage_key),
    enabled: !!file && needBlob,
    staleTime: 10 * 60_000,
    gcTime: 10 * 60_000,
    retry: false,
  })
  const [printing, setPrinting] = useState(false)

  async function print() {
    if (!file || !look || printing) return
    setPrinting(true)
    try {
      const blob = blobQ.data ?? (await fetchBlob(file.storage_key))
      if (look.kind === 'pdf') await printPdf(blob)
      else if (look.kind === 'image') await printImage(blob, file.name)
      else if (look.kind === 'office') await printHtml(file.name, await officePrintHtml(blob, file.name, look.office))
    } catch {
      toast.error(tr('Не удалось подготовить файл к печати. Скачайте его и распечатайте из программы.'))
    } finally {
      setPrinting(false)
    }
  }

  if (!file || !look) return null
  const printable = look.kind === 'pdf' || look.kind === 'image' || look.kind === 'office'
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[100svh] max-h-[100svh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[94svh] sm:max-h-[94svh] sm:w-[94vw] sm:max-w-none sm:rounded-xl"
        onKeyDown={(e) => {
          if (list.length < 2 || (e.target as HTMLElement).closest('input, textarea, [contenteditable="true"]')) return
          if (e.key === 'ArrowLeft') go(-1)
          if (e.key === 'ArrowRight') go(1)
        }}
      >
        <div className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
          {list.length > 1 && (
            <>
              <Button type="button" variant="ghost" size="icon" aria-label={tr('Предыдущий файл')} onClick={() => go(-1)}>
                <ChevronLeft />
              </Button>
              <span className="text-xs tabular-nums text-muted-foreground">
                {index + 1} / {list.length}
              </span>
              <Button type="button" variant="ghost" size="icon" aria-label={tr('Следующий файл')} onClick={() => go(1)}>
                <ChevronRight />
              </Button>
            </>
          )}
          <FileTypeIcon name={file.name} mime={file.mime} className="ml-1 size-7" />
          <div className="min-w-0 flex-1 px-1.5">
            <DialogTitle className="truncate text-sm font-medium">{file.name}</DialogTitle>
            <DialogDescription className="truncate text-xs">{formatBytes(file.size_bytes)}</DialogDescription>
          </div>
          {printable && (
            <Button type="button" variant="ghost" size="sm" disabled={printing} onClick={() => void print()}>
              {printing ? <Loader2 className="animate-spin" /> : <Printer />}
              <span className="max-md:sr-only">{tr('Печать')}</span>
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={() => void download(file).catch(() => toast.error(tr('Не удалось скачать файл.')))}>
            <Download />
            <span className="max-md:sr-only">{tr('Скачать')}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={tr('Открыть в новой вкладке')}
            title={tr('Открыть в новой вкладке')}
            onClick={() => void openFile(file.storage_key).catch(() => toast.error(tr('Не удалось открыть файл.')))}
          >
            <ExternalLink />
          </Button>
          <Button type="button" variant="ghost" size="icon" aria-label={tr('Закрыть')} onClick={onClose}>
            <X />
          </Button>
        </div>
        <div className="relative min-h-0 flex-1 bg-muted/40">
          {look.kind === 'image' && <ImageBody key={file.id} file={file} />}
          {look.kind === 'pdf' &&
            (blobQ.data ? (
              <PdfView key={file.id} blob={blobQ.data} />
            ) : blobQ.isError ? (
              <Message>{tr('Не удалось открыть файл. Попробуйте ещё раз или скачайте его.')}</Message>
            ) : (
              <Message>{tr('Открываем файл…')}</Message>
            ))}
          {look.kind === 'office' && (
            <div className="h-full overflow-auto bg-card">
              <OfficeViewer key={file.id} storageKey={file.storage_key} name={file.name} kind={look.office} />
            </div>
          )}
          {(look.kind === 'video' || look.kind === 'audio') && <MediaBody key={file.id} file={file} video={look.kind === 'video'} />}
          {look.kind === 'dwg' && <DwgViewer key={file.id} storageKey={file.storage_key} name={file.name} size={file.size_bytes} />}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Message({ children }: { children: React.ReactNode }) {
  return <p className="grid h-full place-items-center p-6 text-center text-sm text-muted-foreground">{children}</p>
}

function ImageBody({ file }: { file: ViewerItem }) {
  const { data: url, isError } = useQuery(signedUrlQuery(file.storage_key))
  if (isError) return <Message>{tr('Не удалось открыть файл. Попробуйте ещё раз или скачайте его.')}</Message>
  return <div className="grid h-full place-items-center overflow-auto p-2">{url && <img src={url} alt={file.name} className="max-h-full max-w-full object-contain" />}</div>
}

function MediaBody({ file, video }: { file: ViewerItem; video: boolean }) {
  const { data: url } = useQuery(signedUrlQuery(file.storage_key))
  const [failed, setFailed] = useState(false)
  if (failed) return <Message>{tr('Браузер не умеет воспроизводить этот файл. Скачайте его.')}</Message>
  if (!url) return <Message>{tr('Открываем файл…')}</Message>
  return (
    <div className="grid h-full place-items-center p-4">
      {video ? (
        <video src={url} controls autoPlay className="max-h-full max-w-full" onError={() => setFailed(true)} />
      ) : (
        <audio src={url} controls autoPlay className="w-full max-w-lg" onError={() => setFailed(true)} />
      )}
    </div>
  )
}
