import { tr } from '@/lib/tr'
import { currentLocale } from '@/lib/i18n'
import { ArrowLeft, ArrowRight, ArrowUp, ChevronRight, Grid2x2, Grid3x3, LayoutGrid, LayoutList, List, type LucideIcon, RotateCw, Rows3, Search, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DOC_TYPE_LABELS, type DocumentRow } from '@/features/documents/api'
import { fileKind } from '@/features/documents/file-kind'
import type { FolderNode } from '@/features/documents/folders-api'
import { cn } from '@/lib/utils'

// Страница документов «как папка в Windows»: адресная строка, лента команд, дерево, область сведений, строка состояния.

// ---------------------------------------------------------------------------
// Вид и сортировка — запоминаются в браузере
// ---------------------------------------------------------------------------
export type DocView = 'xl' | 'large' | 'medium' | 'small' | 'list' | 'details' | 'tiles'
export const VIEWS: { value: DocView; label: string; icon: LucideIcon }[] = [
  { value: 'xl', label: tr('Огромные значки'), icon: Square },
  { value: 'large', label: tr('Крупные значки'), icon: Grid2x2 },
  { value: 'medium', label: tr('Обычные значки'), icon: Grid3x3 },
  { value: 'small', label: tr('Мелкие значки'), icon: LayoutGrid },
  { value: 'list', label: tr('Список'), icon: List },
  { value: 'details', label: tr('Таблица'), icon: Rows3 },
  { value: 'tiles', label: tr('Плитка'), icon: LayoutList },
]
const VIEW_VALUES = new Set(VIEWS.map((v) => v.value))

export type SortKey = 'name' | 'modified' | 'type' | 'size'
export interface SortState {
  key: SortKey
  desc: boolean
}
export const SORT_KEYS: { value: SortKey; label: string }[] = [
  { value: 'name', label: tr('Имя') },
  { value: 'modified', label: tr('Дата изменения') },
  { value: 'type', label: tr('Тип') },
  { value: 'size', label: tr('Размер') },
]

interface Prefs {
  view: DocView
  sort: SortState
  pane: boolean
}
const PREFS_KEY = 'doc-explorer'

function readPrefs(): Prefs {
  const fallback: Prefs = { view: 'large', sort: { key: 'name', desc: false }, pane: false }
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (raw) {
      const p = JSON.parse(raw) as Partial<Prefs>
      return {
        view: p.view && VIEW_VALUES.has(p.view) ? p.view : fallback.view,
        sort: p.sort && SORT_KEYS.some((s) => s.value === p.sort!.key) ? { key: p.sort.key, desc: !!p.sort.desc } : fallback.sort,
        pane: !!p.pane,
      }
    }
    // прежняя настройка: «Значки» или «Таблица»
    if (localStorage.getItem('doc-view') === 'table') return { ...fallback, view: 'details' }
  } catch {
    /* хранилище недоступно */
  }
  return fallback
}

/** Вид, сортировка и область сведений: кто привык к таблице, так её и увидит. */
export function useExplorerPrefs() {
  const [prefs, setPrefs] = useState<Prefs>(readPrefs)
  const patch = (p: Partial<Prefs>) =>
    setPrefs((prev) => {
      const next = { ...prev, ...p }
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next))
      } catch {
        /* не запомнится */
      }
      return next
    })
  return {
    ...prefs,
    setView: (view: DocView) => patch({ view }),
    setSort: (sort: SortState) => patch({ sort }),
    setPane: (pane: boolean) => patch({ pane }),
  }
}

// ---------------------------------------------------------------------------
// Элементы: папки и документы в одном списке
// ---------------------------------------------------------------------------
/** Ключ элемента в выделении: у документа — его id, у папки — «f:» и id. */
export const folderKey = (id: string) => `f:${id}`
export const isFolderKey = (key: string) => key.startsWith('f:')

/** Элемент под курсором: плитка или строка помечены data-key. */
export const keyFromEvent = (e: { target: EventTarget | null }) => (e.target instanceof Element ? (e.target.closest<HTMLElement>('[data-key]')?.dataset.key ?? null) : null)

export type ExItem =
  | { kind: 'folder'; key: string; name: string; folder: FolderNode; count: number; items: number; modified: string | null }
  | { kind: 'doc'; key: string; name: string; doc: DocumentRow; modified: string; size: number | null }

export function typeLabel(item: ExItem): string {
  if (item.kind === 'folder') return tr('Папка')
  const k = fileKind(item.doc.file_name, item.doc.file_mime)
  return k ? `${DOC_TYPE_LABELS[item.doc.doc_type]} · ${k.label}` : DOC_TYPE_LABELS[item.doc.doc_type]
}

const collator = () => new Intl.Collator(currentLocale(), { numeric: true, sensitivity: 'base' })

/** Папки всегда сверху, как в проводнике; внутри — по выбранному столбцу. */
export function sortItems(items: ExItem[], sort: SortState): ExItem[] {
  const c = collator()
  const byName = (a: ExItem, b: ExItem) => c.compare(a.name, b.name)
  const cmp = (a: ExItem, b: ExItem): number => {
    switch (sort.key) {
      case 'modified':
        return (a.modified ?? '').localeCompare(b.modified ?? '') || byName(a, b)
      case 'type':
        return c.compare(typeLabel(a), typeLabel(b)) || byName(a, b)
      case 'size': {
        const sa = a.kind === 'doc' ? (a.size ?? 0) : a.count
        const sb = b.kind === 'doc' ? (b.size ?? 0) : b.count
        return sa - sb || byName(a, b)
      }
      default:
        return byName(a, b)
    }
  }
  return [...items].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
    const r = cmp(a, b)
    return sort.desc ? -r : r
  })
}

export function formatSize(bytes: number | null | undefined): string {
  if (bytes == null) return ''
  const nf = (n: number, d = 1) => new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: d }).format(n)
  if (bytes < 1024) return tr('{{n}} байт', { n: bytes })
  if (bytes < 1024 ** 2) return tr('{{n}} КБ', { n: nf(Math.ceil(bytes / 1024), 0) })
  if (bytes < 1024 ** 3) return tr('{{n}} МБ', { n: nf(bytes / 1024 ** 2) })
  return tr('{{n}} ГБ', { n: nf(bytes / 1024 ** 3) })
}

const stampFmt = () => new Intl.DateTimeFormat(currentLocale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
export const formatStamp = (iso: string | null | undefined) => (iso ? stampFmt().format(new Date(iso)) : '')

// ---------------------------------------------------------------------------
// Значки: папка и лист с меткой типа — как в Windows
// ---------------------------------------------------------------------------
export function FolderGlyph({ full, className }: { full?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 48 40" className={className} aria-hidden>
      <path d="M2 6a3 3 0 0 1 3-3h12.2a3 3 0 0 1 2.2.9L22.6 7H43a3 3 0 0 1 3 3v24a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z" fill="#E8A317" />
      {full && <rect x="6" y="9" width="36" height="20" rx="1.5" fill="#fff" stroke="#d6d3cd" strokeWidth=".75" />}
      {full && <path d="M10 14h20M10 18h26M10 22h16" stroke="#cbd5e1" strokeWidth="1.2" />}
      <path d="M2 14.5a3 3 0 0 1 3-3h38a3 3 0 0 1 3 3V34a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z" fill="#FFC83D" />
      <path d="M2 14.5a3 3 0 0 1 3-3h38a3 3 0 0 1 3 3v1H2z" fill="#FFD866" />
    </svg>
  )
}

const KIND_COLORS: Record<string, string> = {
  PDF: '#e5484d',
  XLS: '#30a46c',
  DOC: '#3e63dd',
  DWG: '#e0a100',
  IMG: '#8e4ec6',
  TXT: '#64748b',
  ZIP: '#64748b',
  BIM: '#12a594',
}

export function DocGlyph({ d, px }: { d: Pick<DocumentRow, 'file_name' | 'file_mime'>; px: number }) {
  const k = fileKind(d.file_name, d.file_mime)
  const color = (k && KIND_COLORS[k.label]) ?? '#94a3b8'
  const label = px >= 32 ? k?.label : undefined
  return (
    <svg viewBox="0 0 40 48" width={px * (40 / 48)} height={px} className="shrink-0" aria-hidden>
      <path d="M6 1.5h20.5L37 12v32.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-41a2 2 0 0 1 2-2z" fill="#fff" stroke="#c8ccd2" />
      <path d="M26.5 1.5V10a2 2 0 0 0 2 2H37" fill="#eef0f3" stroke="#c8ccd2" />
      {label ? (
        <>
          <rect x="1" y="27" width="30" height="13" rx="2" fill={color} />
          <text x="16" y="36.6" textAnchor="middle" fontSize="9" fontWeight="700" fill="#fff" fontFamily="system-ui, sans-serif">
            {label}
          </text>
        </>
      ) : (
        <rect x="4" y="34" width="33" height="10.5" fill={color} />
      )}
    </svg>
  )
}

// ---------------------------------------------------------------------------
// Адресная строка: назад, вперёд, вверх, обновить, путь, поиск
// ---------------------------------------------------------------------------
export function AddressBar({ crumbs, rootLabel, extra, onRoot, onCrumb, crumbDrop, dropOn, canBack, canForward, onBack, onForward, onUp, onRefresh, refreshing, query, onQuery, searchLabel }: {
  /** папки от верхней до текущей */
  crumbs: FolderNode[]
  rootLabel: string
  /** последний шаг пути, который не папка («Все документы», «Результаты поиска») */
  extra?: string
  onRoot: () => void
  onCrumb: (id: string) => void
  /** куда можно бросить перетаскиваемое: null — корень */
  crumbDrop?: (folderId: string | null) => React.HTMLAttributes<HTMLElement>
  dropOn?: string | null
  canBack: boolean
  canForward: boolean
  onBack: () => void
  onForward: () => void
  onUp?: () => void
  onRefresh: () => void
  refreshing: boolean
  query: string
  onQuery: (q: string) => void
  searchLabel: string
}) {
  const nav = useRef<HTMLElement>(null)
  // длинный путь прокручиваем к концу, как в проводнике
  useEffect(() => {
    if (nav.current) nav.current.scrollLeft = nav.current.scrollWidth
  }, [crumbs.length, extra])
  const crumbCls = (active: boolean, key: string) =>
    cn('shrink-0 rounded px-1.5 py-0.5 hover:bg-muted', active ? 'text-foreground' : 'text-foreground/80', dropOn === key && 'bg-sky-500/20 ring-1 ring-sky-500')
  return (
    <div className="flex flex-wrap items-center gap-1 border-b px-2 py-1.5 sm:flex-nowrap">
      <div className="flex shrink-0 items-center">
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={tr('Назад')} title={tr('Назад (Alt+←)')} disabled={!canBack} onClick={onBack}>
          <ArrowLeft />
        </Button>
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={tr('Вперёд')} title={tr('Вперёд (Alt+→)')} disabled={!canForward} onClick={onForward}>
          <ArrowRight />
        </Button>
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={tr('На уровень выше')} title={tr('На уровень выше (Alt+↑)')} disabled={!onUp} onClick={onUp}>
          <ArrowUp />
        </Button>
        <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={tr('Обновить')} title={tr('Обновить (F5)')} onClick={onRefresh}>
          <RotateCw className={cn(refreshing && 'animate-spin')} />
        </Button>
      </div>
      <nav ref={nav} aria-label={tr('Путь')} className="flex h-8 min-w-0 flex-1 items-center gap-0.5 overflow-x-auto whitespace-nowrap rounded-md border bg-background px-1.5 text-sm [scrollbar-width:none] max-sm:order-last max-sm:basis-full">
        <FolderGlyph className="mr-0.5 h-4 w-5 shrink-0" />
        <button type="button" className={crumbCls(crumbs.length === 0 && !extra, 'root')} onClick={onRoot} {...crumbDrop?.(null)}>
          {rootLabel}
        </button>
        {crumbs.map((c, i) => (
          <span key={c.id} className="flex shrink-0 items-center gap-0.5">
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
            <button type="button" aria-current={i === crumbs.length - 1 && !extra ? 'page' : undefined} className={crumbCls(i === crumbs.length - 1, c.id)} onClick={() => onCrumb(c.id)} {...crumbDrop?.(c.id)}>
              {c.name}
            </button>
          </span>
        ))}
        {extra && (
          <span className="flex shrink-0 items-center gap-0.5">
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
            <span className="px-1.5" aria-current="page">
              {extra}
            </span>
          </span>
        )}
      </nav>
      <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none xl:w-80">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input
          type="search"
          aria-label={tr('Поиск по названию, шифру и тексту документов')}
          placeholder={searchLabel}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && query && (e.stopPropagation(), onQuery(''))}
          className="h-8 w-full rounded-md border bg-background pl-8 pr-7 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button type="button" aria-label={tr('Очистить поиск')} className="absolute right-1 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-muted" onClick={() => onQuery('')}>
            <X className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Кнопка ленты команд: значок, подпись (на узком экране — только значок)
// ---------------------------------------------------------------------------
export const CommandButton = ({ icon: Icon, label, hint, wide, className, ...props }: React.ComponentProps<'button'> & { icon: LucideIcon; label: string; hint?: string; wide?: boolean }) => (
  <Button type="button" variant="ghost" size="sm" aria-label={label} title={hint ?? label} className={cn('h-8 gap-1.5 px-2 font-normal', className)} {...props}>
    <Icon />
    {wide && <span className="max-2xl:sr-only">{label}</span>}
  </Button>
)

export const CommandSep = () => <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-border" />

// ---------------------------------------------------------------------------
// Удаление выбранного
// ---------------------------------------------------------------------------
export function DeleteItemsDialog({ docs, folders, skipped, busy, onConfirm, onClose }: {
  docs: number
  folders: number
  /** выбрано, но удалить нельзя: нет права */
  skipped: number
  busy: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  const what =
    docs > 0 && folders > 0
      ? tr('Удалить документов: {{docs}} и папок: {{folders}}?', { docs, folders })
      : folders > 0
        ? tr('Удалить папок: {{n}}?', { n: folders })
        : tr('Удалить документов: {{n}}?', { n: docs })
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{what}</DialogTitle>
          <DialogDescription>
            {docs > 0 && tr('Документы пропадут из списка проекта вместе с версиями.')}{' '}
            {folders > 0 && tr('Содержимое удаляемых папок не удаляется: оно поднимется на уровень выше.')}{' '}
            {skipped > 0 && tr('Ещё {{n}} из выбранного вы удалять не вправе — оно останется.', { n: skipped })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{tr('Отмена')}</Button>
          <Button variant="destructive" disabled={busy} onClick={onConfirm} autoFocus>
            {busy ? tr('Удаляем…') : tr('Удалить')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
