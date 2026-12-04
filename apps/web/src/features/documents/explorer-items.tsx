import { tr } from '@/lib/tr'
import { ArrowDown, ArrowUp, BellRing } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DOC_TYPE_LABELS } from '@/features/documents/api'
import { DocThumb } from '@/features/documents/doc-thumb'
import { DocGlyph, FolderGlyph, formatSize, formatStamp, SORT_KEYS, type DocView, type ExItem, type SortKey, type SortState } from '@/features/documents/explorer'
import { cn } from '@/lib/utils'

// Отрисовка папок и документов во всех видах проводника. Поведение (выделение, меню, клавиши) — на странице.

export interface ItemHandlers {
  onClick: (e: React.MouseEvent, item: ExItem) => void
  onOpen: (item: ExItem) => void
  onToggle: (item: ExItem) => void
  onDragStart: (e: React.DragEvent, item: ExItem) => void
  /** куда можно бросить: только папки */
  dropProps: (item: ExItem) => React.HTMLAttributes<HTMLElement>
  onRename: (item: ExItem, name: string) => void
  onRenameCancel: () => void
}

export interface ItemState {
  picked: Set<string>
  focusKey: string | null
  cut: Set<string>
  renamingKey: string | null
  dropOn: string | null
  canThumbs: boolean
  canDrag: boolean
  /** рамку фокуса показываем только при работе с клавиатуры */
  showFocus: boolean
  /** где лежит документ — когда видны документы из разных папок */
  locationOf: (item: ExItem) => string | undefined
}

export const itemDomId = (key: string) => `ex-${key}`

const itemBase =
  'group/item relative cursor-default select-none outline-none [-webkit-touch-callout:none] hover:bg-sky-500/10 aria-selected:bg-sky-500/20 aria-selected:hover:bg-sky-500/25 aria-selected:ring-1 aria-selected:ring-inset aria-selected:ring-sky-500/40 data-[cut=true]:opacity-50'

function itemProps(item: ExItem, s: ItemState, h: ItemHandlers, className: string) {
  const isFolder = item.kind === 'folder'
  return {
    id: itemDomId(item.key),
    role: 'option',
    'aria-selected': s.picked.has(item.key),
    'data-key': item.key,
    'data-focused': s.focusKey === item.key,
    'data-cut': s.cut.has(item.key),
    title: item.kind === 'doc' ? [item.name, item.doc.code, s.locationOf(item)].filter(Boolean).join('\n') : item.name,
    draggable: s.canDrag && s.renamingKey !== item.key,
    onDragStart: (e: React.DragEvent) => h.onDragStart(e, item),
    onClick: (e: React.MouseEvent) => h.onClick(e, item),
    onDoubleClick: () => h.onOpen(item),
    className: cn(itemBase, className, s.showFocus && s.focusKey === item.key && 'ring-1 ring-inset ring-sky-600', isFolder && s.dropOn === item.key && 'bg-sky-500/25 ring-1 ring-inset ring-sky-500'),
    ...(isFolder ? h.dropProps(item) : {}),
  }
}

function Check({ item, s, h }: { item: ExItem; s: ItemState; h: ItemHandlers }) {
  const on = s.picked.has(item.key)
  return (
    <input
      type="checkbox"
      tabIndex={-1}
      aria-label={tr('Выбрать: {{title}}', { title: item.name })}
      checked={on}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onChange={() => h.onToggle(item)}
      className={cn('size-3.5 shrink-0 accent-sky-600 opacity-0 group-hover/item:opacity-100 [@media(pointer:coarse)]:opacity-100', on && 'opacity-100')}
    />
  )
}

/** Переименование на месте, как F2 в проводнике: Enter — сохранить, Esc — отменить. */
function RenameField({ item, h, multiline }: { item: ExItem; h: ItemHandlers; multiline?: boolean }) {
  const [value, setValue] = useState(item.name)
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.select()
  }, [])
  const commit = () => {
    if (done.current) return
    done.current = true
    const v = value.trim()
    if (v && v !== item.name) h.onRename(item, v)
    else h.onRenameCancel()
  }
  const common = {
    value,
    'aria-label': tr('Новое имя'),
    maxLength: item.kind === 'folder' ? 120 : 300,
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => setValue(e.target.value.replace(/\n/g, '')),
    onBlur: commit,
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
    onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    onKeyDown: (e: React.KeyboardEvent) => {
      e.stopPropagation()
      if (e.key === 'Enter') {
        e.preventDefault()
        commit()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        done.current = true
        h.onRenameCancel()
      }
    },
    className: 'w-full rounded-sm border border-sky-600 bg-background px-1 text-sm text-foreground outline-none',
  }
  return multiline ? <textarea ref={ref} rows={2} {...common} className={cn(common.className, 'resize-none text-center leading-snug')} /> : <input ref={ref} type="text" {...common} className={cn(common.className, 'h-6')} />
}

function Name({ item, s, h, className, multiline }: { item: ExItem; s: ItemState; h: ItemHandlers; className?: string; multiline?: boolean }) {
  if (s.renamingKey === item.key) return <RenameField item={item} h={h} multiline={multiline} />
  return <span className={className}>{item.name}</span>
}

function AckMark({ item }: { item: ExItem }) {
  if (item.kind !== 'doc' || !item.doc.ack_pending) return null
  return <BellRing className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-label={tr('Ознакомьтесь')} />
}

function revisionOf(item: ExItem) {
  if (item.kind !== 'doc') return ''
  const d = item.doc
  return d.current_version_id ? d.current_revision || `№${d.current_version_no}` : tr('черновик')
}

// ---------------------------------------------------------------------------
// Значки: огромные, крупные, обычные
// ---------------------------------------------------------------------------
const ICON_SIZES = {
  xl: { grid: 'grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]', box: 'aspect-[4/3]', folder: 'w-3/4', glyph: 120 },
  large: { grid: 'grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]', box: 'aspect-[4/3]', folder: 'w-3/4', glyph: 80 },
  medium: { grid: 'grid-cols-[repeat(auto-fill,minmax(6.25rem,1fr))]', box: 'h-14', folder: 'h-12 w-14', glyph: 48 },
} as const

function IconItem({ item, s, h, size }: { item: ExItem; s: ItemState; h: ItemHandlers; size: keyof typeof ICON_SIZES }) {
  const z = ICON_SIZES[size]
  const props = itemProps(item, s, h, 'flex flex-col items-center gap-1 rounded-md p-1.5 pb-2 text-center')
  return (
    <div {...props}>
      <span className="absolute left-1.5 top-1.5 z-10 flex">
        <Check item={item} s={s} h={h} />
      </span>
      <div className={cn('grid w-full place-items-center', z.box)}>
        {item.kind === 'folder' ? (
          <FolderGlyph full={item.items > 0} className={z.folder} />
        ) : size === 'medium' ? (
          <DocGlyph d={item.doc} px={z.glyph} />
        ) : (
          <DocThumb d={item.doc} canGenerate={s.canThumbs} peek={false} className="size-full shadow-sm" badgeClassName={size === 'xl' ? 'h-9 min-w-16 px-2 text-sm' : 'h-7 min-w-12 px-2 text-xs'} />
        )}
      </div>
      <span className="flex w-full items-start justify-center gap-1">
        <AckMark item={item} />
        <Name item={item} s={s} h={h} multiline className={cn('line-clamp-2 break-words text-sm leading-snug', s.picked.has(item.key) && 'line-clamp-none')} />
      </span>
      {size === 'xl' && item.kind === 'doc' && <span className="ident text-xs text-muted-foreground">{revisionOf(item)}</span>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Мелкие значки и список — строка с маленьким значком
// ---------------------------------------------------------------------------
function RowItem({ item, s, h }: { item: ExItem; s: ItemState; h: ItemHandlers }) {
  const props = itemProps(item, s, h, 'flex h-7 min-w-0 items-center gap-1.5 rounded-sm px-1.5 text-sm')
  return (
    <div {...props}>
      {item.kind === 'folder' ? <FolderGlyph full={item.items > 0} className="h-4 w-5 shrink-0" /> : <DocGlyph d={item.doc} px={18} />}
      <Name item={item} s={s} h={h} className="min-w-0 truncate" />
      <AckMark item={item} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Плитка: значок и три строки сведений
// ---------------------------------------------------------------------------
function TileItem({ item, s, h }: { item: ExItem; s: ItemState; h: ItemHandlers }) {
  const props = itemProps(item, s, h, 'flex min-w-0 items-center gap-3 rounded-md p-2')
  const where = s.locationOf(item)
  return (
    <div {...props}>
      {item.kind === 'folder' ? <FolderGlyph full={item.items > 0} className="h-10 w-12 shrink-0" /> : <DocGlyph d={item.doc} px={48} />}
      <div className="flex min-w-0 flex-1 flex-col text-sm leading-snug">
        <span className="flex min-w-0 items-center gap-1">
          <Name item={item} s={s} h={h} className="min-w-0 truncate" />
          <AckMark item={item} />
        </span>
        {item.kind === 'folder' ? (
          <span className="truncate text-xs text-muted-foreground">{item.count > 0 ? tr('Документов: {{n}}', { n: item.count }) : tr('Пусто')}</span>
        ) : (
          <>
            <span className="truncate text-xs text-muted-foreground">
              {DOC_TYPE_LABELS[item.doc.doc_type]} · <span className="ident">{revisionOf(item)}</span>
            </span>
            <span className="truncate text-xs text-muted-foreground">{where ?? formatSize(item.size)}</span>
          </>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Таблица (вид «Подробно»)
// ---------------------------------------------------------------------------
/** Столбцы таблицы: имя растягивается, узкие столбцы прячутся, когда места мало. */
export const DETAIL_COLS = 'grid grid-cols-[minmax(12rem,1fr)_9rem] @2xl/ex:grid-cols-[minmax(12rem,1fr)_9.5rem_9rem] @4xl/ex:grid-cols-[minmax(14rem,1fr)_9.5rem_9rem_5rem_6rem]'
const COL_HIDE: Record<SortKey, string> = { name: '', modified: '', type: 'hidden @2xl/ex:block', size: 'hidden @4xl/ex:block' }

export function DetailsHeader({ sort, onSort, showLocation }: { sort: SortState; onSort: (s: SortState) => void; showLocation: boolean }) {
  const col = (key: SortKey, label: string, className?: string) => {
    const on = sort.key === key
    return (
      <button
        type="button"
        role="columnheader"
        aria-sort={on ? (sort.desc ? 'descending' : 'ascending') : 'none'}
        onClick={() => onSort({ key, desc: on ? !sort.desc : false })}
        className={cn('flex h-full min-w-0 items-center gap-1 border-r px-2 text-left hover:bg-sky-500/10', COL_HIDE[key], className)}
      >
        <span className="truncate">{label}</span>
        {on && (sort.desc ? <ArrowDown className="ml-auto size-3 shrink-0" /> : <ArrowUp className="ml-auto size-3 shrink-0" />)}
      </button>
    )
  }
  const label = (key: SortKey) => SORT_KEYS.find((k) => k.value === key)!.label
  return (
    <div role="row" className={cn(DETAIL_COLS, 'h-8 shrink-0 border-b text-xs text-muted-foreground')} data-no-marquee>
      {col('name', label('name'), 'pl-8')}
      {col('modified', label('modified'))}
      {col('type', label('type'))}
      {col('size', label('size'), 'justify-end text-right')}
      <span className="hidden items-center px-2 @4xl/ex:flex">{showLocation ? tr('Папка') : tr('Ревизия')}</span>
    </div>
  )
}

function DetailRow({ item, s, h, showLocation }: { item: ExItem; s: ItemState; h: ItemHandlers; showLocation: boolean }) {
  const props = itemProps(item, s, h, cn(DETAIL_COLS, 'h-8 items-center text-sm'))
  return (
    <div {...props}>
      <span className="flex min-w-0 items-center gap-1.5 pl-1.5 pr-2">
        <Check item={item} s={s} h={h} />
        {item.kind === 'folder' ? <FolderGlyph full={item.items > 0} className="h-4 w-5 shrink-0" /> : <DocGlyph d={item.doc} px={18} />}
        <Name item={item} s={s} h={h} className="min-w-0 truncate" />
        <AckMark item={item} />
        {item.kind === 'doc' && item.doc.code && <span className="ident hidden shrink-0 truncate text-xs text-muted-foreground @5xl/ex:inline">{item.doc.code}</span>}
      </span>
      <span className="truncate px-2 tabular-nums text-muted-foreground">{formatStamp(item.modified)}</span>
      <span className="hidden truncate px-2 text-muted-foreground @2xl/ex:block">{item.kind === 'folder' ? tr('Папка') : DOC_TYPE_LABELS[item.doc.doc_type]}</span>
      <span className="hidden truncate px-2 text-right tabular-nums text-muted-foreground @4xl/ex:block">{item.kind === 'doc' ? formatSize(item.size) : ''}</span>
      <span className="ident hidden truncate px-2 text-xs text-muted-foreground @4xl/ex:block">{showLocation ? (s.locationOf(item) ?? '') : revisionOf(item)}</span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Все виды
// ---------------------------------------------------------------------------
export function ItemsView({ view, items, s, h, showLocation }: { view: DocView; items: ExItem[]; s: ItemState; h: ItemHandlers; showLocation: boolean }) {
  if (view === 'details') {
    return (
      <div className="flex flex-col py-0.5">
        {items.map((it) => (
          <DetailRow key={it.key} item={it} s={s} h={h} showLocation={showLocation} />
        ))}
      </div>
    )
  }
  if (view === 'small') {
    return (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-2 gap-y-0.5 p-2">
        {items.map((it) => (
          <RowItem key={it.key} item={it} s={s} h={h} />
        ))}
      </div>
    )
  }
  if (view === 'list') {
    return (
      <div className="columns-[15rem] gap-x-2 p-2 [&>*]:mb-0.5 [&>*]:break-inside-avoid">
        {items.map((it) => (
          <RowItem key={it.key} item={it} s={s} h={h} />
        ))}
      </div>
    )
  }
  if (view === 'tiles') {
    return (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-1 p-2">
        {items.map((it) => (
          <TileItem key={it.key} item={it} s={s} h={h} />
        ))}
      </div>
    )
  }
  return (
    <div className={cn('grid gap-1 p-2', ICON_SIZES[view].grid)}>
      {items.map((it) => (
        <IconItem key={it.key} item={it} s={s} h={h} size={view} />
      ))}
    </div>
  )
}
