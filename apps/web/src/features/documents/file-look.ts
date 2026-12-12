import { DWG_VIEWER_ENABLED } from '@/features/documents/dwg-viewer'
import { OFFICE_MAX_BYTES, officeKind, type OfficeKind } from '@/features/documents/office'

/** Чем показать файл в окне просмотра (FileViewer). Отдельно от самого окна — чтобы его можно было грузить лениво. */
export type FileLook =
  | { kind: 'image' }
  | { kind: 'pdf' }
  | { kind: 'office'; office: OfficeKind }
  | { kind: 'video' }
  | { kind: 'audio' }
  | { kind: 'dwg' }

const PDF_MAX_BYTES = 60 * 1024 * 1024

/** null — показать нельзя, только скачать или открыть в браузере. */
export function fileLook(f: { name: string; mime: string | null; size_bytes: number }): FileLook | null {
  const name = f.name.toLowerCase()
  const mime = (f.mime || '').toLowerCase()
  if ((mime.startsWith('image/') && !/svg|tiff|heic/.test(mime)) || /\.(png|jpe?g|gif|webp|bmp|avif)$/.test(name)) return { kind: 'image' }
  if ((mime === 'application/pdf' || name.endsWith('.pdf')) && f.size_bytes <= PDF_MAX_BYTES) return { kind: 'pdf' }
  const office = officeKind(f.name, f.mime)
  if (office && f.size_bytes <= OFFICE_MAX_BYTES) return { kind: 'office', office }
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/.test(name)) return { kind: 'video' }
  if (mime.startsWith('audio/') || /\.(mp3|m4a|ogg|wav|aac|opus)$/.test(name)) return { kind: 'audio' }
  if (DWG_VIEWER_ENABLED && /\.(dwg|dxf)$/.test(name)) return { kind: 'dwg' }
  return null
}
