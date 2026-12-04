import { tr } from '@/lib/tr'
import { Link } from '@tanstack/react-router'
import { BellRing, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DOC_TYPE_LABELS } from '@/features/documents/api'
import { DocThumb } from '@/features/documents/doc-thumb'
import { FolderGlyph, formatSize, formatStamp, type ExItem } from '@/features/documents/explorer'
import { FileKindBadge } from '@/features/documents/file-kind'
import { DEFAULT_DISCIPLINE_STYLE, DISCIPLINE_STYLES } from '@/features/tasks/api'

// Область сведений справа, как в проводнике: что выбрано и его свойства.

type Discipline = { code: string; name: string; color: string | null }

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === '') return null
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2 py-1 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

export function DetailsPane({ code, selected, current, disciplines, canThumbs, onClose }: {
  code: string
  selected: ExItem[]
  /** что показать, когда ничего не выбрано: текущая папка */
  current: { name: string; items: number; docs: number }
  disciplines: Map<string, Discipline>
  canThumbs: boolean
  onClose: () => void
}) {
  const one = selected.length === 1 ? selected[0] : null
  const size = selected.reduce((s, it) => s + (it.kind === 'doc' ? (it.doc.file_size ?? 0) : 0), 0)
  return (
    <aside aria-label={tr('Сведения')} className="flex w-72 shrink-0 flex-col overflow-y-auto border-l bg-card max-xl:hidden">
      <div className="flex items-center justify-between px-3 pt-2">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{tr('Сведения')}</span>
        <Button type="button" size="icon" variant="ghost" className="size-7" aria-label={tr('Скрыть сведения')} onClick={onClose}>
          <X />
        </Button>
      </div>
      {!one ? (
        <div className="flex flex-1 flex-col items-center gap-3 px-4 pb-6 pt-8 text-center">
          <FolderGlyph full={selected.length > 1 || current.items > 0} className="w-28" />
          {selected.length > 1 ? (
            <>
              <p className="font-medium">{tr('Выбрано элементов: {{n}}', { n: selected.length })}</p>
              {size > 0 && <p className="text-sm text-muted-foreground">{tr('Общий размер: {{size}}', { size: formatSize(size) })}</p>}
            </>
          ) : (
            <>
              <p className="font-medium">{current.name}</p>
              <p className="text-sm text-muted-foreground">{tr('Элементов: {{n}}', { n: current.items })}</p>
              <p className="max-w-56 text-xs text-muted-foreground">{tr('Выберите файл, чтобы увидеть его сведения.')}</p>
            </>
          )}
        </div>
      ) : one.kind === 'folder' ? (
        <div className="flex flex-col gap-3 px-4 pb-6 pt-4">
          <div className="grid place-items-center py-4">
            <FolderGlyph full={one.items > 0} className="w-32" />
          </div>
          <p className="break-words text-base font-semibold">{one.name}</p>
          <dl>
            <Row label={tr('Тип')}>{tr('Папка')}</Row>
            <Row label={tr('Расположение')}>{one.folder.path.includes(' / ') ? one.folder.path.slice(0, one.folder.path.lastIndexOf(' / ')) : tr('Документы')}</Row>
            <Row label={tr('Содержит')}>{tr('Папок: {{f}}, документов: {{d}}', { f: one.folder.children.length, d: one.items - one.folder.children.length })}</Row>
            <Row label={tr('Всего документов')}>{one.count}</Row>
            <Row label={tr('Создана')}>{formatStamp(one.modified)}</Row>
          </dl>
        </div>
      ) : (
        <DocDetails code={code} item={one} disciplines={disciplines} canThumbs={canThumbs} />
      )}
    </aside>
  )
}

function DocDetails({ code, item, disciplines, canThumbs }: { code: string; item: Extract<ExItem, { kind: 'doc' }>; disciplines: Map<string, Discipline>; canThumbs: boolean }) {
  const d = item.doc
  const disc = d.discipline_id ? disciplines.get(d.discipline_id) : null
  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-2">
      <DocThumb d={d} canGenerate={canThumbs} peek={false} className="aspect-[4/3] w-full" badgeClassName="h-9 min-w-16 px-2 text-sm" />
      <div className="flex flex-col gap-1">
        <p className="break-words text-base font-semibold leading-snug">{d.title}</p>
        {d.code && <p className="ident text-xs text-muted-foreground">{d.code}</p>}
        {d.ack_pending && (
          <span className="inline-flex w-fit items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
            <BellRing className="size-3.5" aria-hidden />
            {tr('Ознакомьтесь')}
          </span>
        )}
      </div>
      <Button asChild size="sm">
        <Link to="/projects/$code/plan/$id" params={{ code, id: d.id }}>
          {tr('Открыть')}
        </Link>
      </Button>
      <dl>
        <Row label={tr('Тип')}>{DOC_TYPE_LABELS[d.doc_type]}</Row>
        <Row label={tr('Направление')}>
          {disc ? (
            <span className="inline-flex items-center gap-1.5">
              <span className={`ident rounded px-1.5 py-0.5 text-xs font-medium ${(disc.color && DISCIPLINE_STYLES[disc.color]) || DEFAULT_DISCIPLINE_STYLE}`}>{disc.code}</span>
              {disc.name}
            </span>
          ) : null}
        </Row>
        <Row label={tr('Версия')}>
          {d.current_version_id ? (
            <span className="ident">{d.current_revision || `№${d.current_version_no}`}</span>
          ) : (
            <span className="text-muted-foreground">{tr('не выпущен')}</span>
          )}
          {d.latest_status === 'draft' && d.current_version_id && <span className="block text-xs text-muted-foreground">{tr('Есть черновик новой версии')}</span>}
        </Row>
        <Row label={tr('Версий')}>{d.versions}</Row>
        <Row label={tr('Выпущен')}>{formatStamp(d.published_at)}</Row>
        <Row label={tr('Изменён')}>{formatStamp(d.updated_at)}</Row>
        <Row label={tr('Файл')}>
          {d.file_name ? (
            <span className="flex items-start gap-1.5">
              <FileKindBadge name={d.file_name} mime={d.file_mime} />
              <span className="min-w-0 break-all">{d.file_name}</span>
            </span>
          ) : null}
        </Row>
        <Row label={tr('Размер')}>{formatSize(d.file_size)}</Row>
        <Row label={tr('Места')}>{d.location_paths.length > 0 ? <span className="ident text-xs">{d.location_paths.join(', ')}</span> : null}</Row>
        <Row label={tr('Видимость')}>{d.visibility === 'external' ? tr('подрядчикам и заказчику') : tr('команде')}</Row>
      </dl>
    </div>
  )
}
