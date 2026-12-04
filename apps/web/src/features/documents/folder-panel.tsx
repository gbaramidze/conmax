import { tr } from '@/lib/tr'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Folder, FolderInput, FolderOpen, FolderPlus, Layers, type LucideIcon, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { createContext, useContext, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/features/auth/auth-provider'
import type { DocumentRow } from '@/features/documents/api'
import { FolderGlyph } from '@/features/documents/explorer'
import { cn } from '@/lib/utils'
import {
  buildFolderTree,
  createFolder,
  deleteFolder,
  folderErrorText,
  moveFolder,
  renameFolder,
  subtreeIds,
  type FolderNode,
  type FolderRow,
} from '@/features/documents/folders-api'

/** 'all' — корень (папки верхнего уровня и документы без папки), 'flat' — все документы проекта списком, иначе id папки */
export type FolderSelection = 'all' | 'flat' | string

// ---------------------------------------------------------------------------
// Небольшие диалоги
// ---------------------------------------------------------------------------
export function NameDialog({ title, description, label = tr('Название папки'), maxLength = 120, initial, submitLabel, busy, onSubmit, onClose }: {
  title: string
  label?: string
  maxLength?: number
  description?: string
  initial: string
  submitLabel: string
  busy: boolean
  onSubmit: (name: string) => void
  onClose: () => void
}) {
  const [name, setName] = useState(initial)
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (name.trim() && !busy) onSubmit(name.trim())
          }}
        >
          <Input aria-label={label} value={name} maxLength={maxLength} autoFocus onChange={(e) => setName(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>{tr('Отмена')}</Button>
            <Button type="submit" disabled={!name.trim() || busy}>
              {busy ? tr('Сохраняем…') : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Выбор папки списком с отступами. `disabled` — папки, которые выбрать нельзя (например, сама перемещаемая и её вложенные). */
export function FolderPickerDialog({ title, description, folders, disabled = [], allowRoot = true, busy = false, onPick, onClose }: {
  title: string
  description?: string
  folders: FolderRow[]
  disabled?: string[]
  allowRoot?: boolean
  busy?: boolean
  onPick: (folderId: string | null) => void
  onClose: () => void
}) {
  const { flat } = useMemo(() => buildFolderTree(folders), [folders])
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <ul className="max-h-80 overflow-y-auto rounded-lg border">
          {allowRoot && (
            <li>
              <button type="button" disabled={busy} onClick={() => onPick(null)} className="flex min-h-10 w-full items-center gap-2 px-3 text-left text-sm hover:bg-muted/60 disabled:opacity-50">
                <Layers className="size-4 text-muted-foreground" aria-hidden />{tr('Без папки (корень)')}</button>
            </li>
          )}
          {flat.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                disabled={busy || disabled.includes(f.id)}
                onClick={() => onPick(f.id)}
                className="flex min-h-10 w-full items-center gap-2 px-3 text-left text-sm hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-40"
                style={{ paddingLeft: 12 + f.depth * 16 }}
              >
                <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate">{f.name}</span>
              </button>
            </li>
          ))}
          {flat.length === 0 && !allowRoot && <li className="px-3 py-4 text-sm text-muted-foreground">{tr('Папок пока нет.')}</li>}
        </ul>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{tr('Отмена')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Действия с папкой: общие для дерева папок и вида «Значки»
// ---------------------------------------------------------------------------
export type FolderDlg = { type: 'create'; parent: string | null } | { type: 'rename'; node: FolderNode } | { type: 'move'; node: FolderNode } | { type: 'delete'; node: FolderNode } | null
type Dlg = FolderDlg

export function FolderDialogs({ projectId, folders, dlg, onClose, onCreated, onDeleted }: {
  projectId: string
  folders: FolderRow[]
  dlg: FolderDlg
  onClose: () => void
  /** вызывается сразу после создания, до обновления списка */
  onCreated?: (id: string, parent: string | null) => void
  onDeleted?: (node: FolderNode) => void
}) {
  const queryClient = useQueryClient()
  const { byId } = useMemo(() => buildFolderTree(folders), [folders])
  const run = useMutation({
    mutationFn: async (job: () => Promise<unknown>) => job(),
    onSuccess: async () => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['document-folders', projectId] }), queryClient.invalidateQueries({ queryKey: ['documents', projectId] })])
      onClose()
    },
    onError: (e) => toast.error(folderErrorText(e, tr('Не удалось сохранить. Попробуйте ещё раз.'))),
  })
  if (!dlg) return null
  if (dlg.type === 'create') {
    return (
      <NameDialog
        title={tr('Новая папка')}
        description={dlg.parent ? tr('Внутри «{{v1}}»', { v1: byId.get(dlg.parent)?.name ?? '' }) : tr('В корне проекта')}
        initial=""
        submitLabel={tr('Создать')}
        busy={run.isPending}
        onClose={onClose}
        onSubmit={(name) =>
          run.mutate(async () => {
            const id = await createFolder(projectId, dlg.parent, name)
            onCreated?.(id, dlg.parent)
          })
        }
      />
    )
  }
  if (dlg.type === 'rename') {
    return <NameDialog title={tr('Переименовать папку')} initial={dlg.node.name} submitLabel={tr('Сохранить')} busy={run.isPending} onClose={onClose} onSubmit={(name) => run.mutate(() => renameFolder(dlg.node.id, name))} />
  }
  if (dlg.type === 'move') {
    return (
      <FolderPickerDialog
        title={tr('Переместить «{{name}}»', { name: dlg.node.name })}
        description={tr('Выберите, куда поместить папку вместе с содержимым.')}
        folders={folders}
        disabled={subtreeIds(dlg.node)}
        busy={run.isPending}
        onClose={onClose}
        onPick={(parent) => run.mutate(() => moveFolder(dlg.node.id, parent))}
      />
    )
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !run.isPending && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{tr('Удалить папку «')}{dlg.node.name}»?</DialogTitle>
          <DialogDescription>{tr('Документы и вложенные папки не удаляются: они поднимутся на уровень выше.')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" disabled={run.isPending} onClick={onClose}>{tr('Отмена')}</Button>
          <Button
            variant="destructive"
            disabled={run.isPending}
            onClick={() =>
              run.mutate(async () => {
                await deleteFolder(dlg.node.id)
                onDeleted?.(dlg.node)
              })
            }
          >{tr('Удалить папку')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Область навигации: дерево папок, как слева в проводнике
// ---------------------------------------------------------------------------

/**
 * «Все документы» — плоский список всего проекта; «Документы» — корень: папки верхнего уровня и документы без папки.
 * Папку можно открыть, переименовать, перенести и удалить правой кнопкой; на папку можно бросить документы, папки и файлы с компьютера.
 */
export function FolderPanel({ projectId, folders, docs, selected, onSelect, canEdit, canPublish, dropTarget, dropOn, onDragFolder }: {
  projectId: string
  folders: FolderRow[]
  docs: DocumentRow[]
  selected: FolderSelection
  onSelect: (s: FolderSelection) => void
  canEdit: boolean
  canPublish: boolean
  /** обработчики «бросить сюда» от страницы; ключ подсветки — `tree:<id>` */
  dropTarget: (key: string, folderId: string | null) => React.HTMLAttributes<HTMLElement>
  dropOn: string | null
  onDragFolder?: (e: React.DragEvent, node: FolderNode) => void
}) {
  const { session } = useAuth()
  const uid = session?.user.id
  const { roots, byId } = useMemo(() => buildFolderTree(folders), [folders])
  const [dlg, setDlg] = useState<Dlg>(null)

  const storeKey = `doc-folders-open:${projectId}`
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(storeKey)
      return raw ? new Set(JSON.parse(raw) as string[]) : new Set()
    } catch {
      return new Set()
    }
  })
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      try {
        localStorage.setItem(storeKey, JSON.stringify([...next]))
      } catch {
        /* хранилище недоступно — раскрытые папки не запомнятся */
      }
      return next
    })

  // путь к выбранной папке всегда раскрыт
  const expanded = useMemo(() => {
    const s = new Set(open)
    let cur = selected !== 'all' && selected !== 'flat' ? byId.get(selected) : undefined
    while (cur?.parent_id) {
      s.add(cur.parent_id)
      cur = byId.get(cur.parent_id)
    }
    return s
  }, [open, selected, byId])

  const direct = useMemo(() => {
    const m = new Map<string, number>()
    for (const d of docs) if (d.folder_id) m.set(d.folder_id, (m.get(d.folder_id) ?? 0) + 1)
    return m
  }, [docs])
  const total = (n: FolderNode): number => (direct.get(n.id) ?? 0) + n.children.reduce((s, c) => s + total(c), 0)

  const row = 'group flex h-7 items-center gap-1 rounded-sm pr-1 text-sm'
  const pick = (active: boolean, key: string) =>
    cn(active ? 'bg-sky-500/20 hover:bg-sky-500/25' : 'hover:bg-sky-500/10', dropOn === key && 'bg-sky-500/25 ring-1 ring-inset ring-sky-500')

  function renderNode(n: FolderNode, depth: number) {
    const isOpen = expanded.has(n.id)
    const active = selected === n.id
    const canDelete = canPublish || n.created_by === uid
    const key = `tree:${n.id}`
    const actions = canEdit && (
      <>
        <MenuItemX onSelect={() => setDlg({ type: 'create', parent: n.id })} icon={FolderPlus} label={tr('Новая подпапка')} />
        <MenuItemX onSelect={() => setDlg({ type: 'rename', node: n })} icon={Pencil} label={tr('Переименовать')} />
        <MenuItemX onSelect={() => setDlg({ type: 'move', node: n })} icon={FolderInput} label={tr('Переместить в…')} />
        {canDelete && <MenuItemX onSelect={() => setDlg({ type: 'delete', node: n })} icon={Trash2} label={tr('Удалить папку')} destructive />}
      </>
    )
    return (
      <li key={n.id} role="treeitem" aria-expanded={n.children.length > 0 ? isOpen : undefined} aria-selected={active}>
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div className={cn(row, pick(active, key))} {...dropTarget(key, n.id)}>
              <button
                type="button"
                tabIndex={-1}
                aria-label={isOpen ? tr('Свернуть') : tr('Развернуть')}
                className={cn('grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground hover:text-foreground', n.children.length === 0 && 'invisible')}
                style={{ marginLeft: depth * 14 }}
                onClick={() => toggle(n.id)}
              >
                {isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              </button>
              <button
                type="button"
                aria-current={active ? 'true' : undefined}
                draggable={canEdit && !!onDragFolder}
                onDragStart={(e) => onDragFolder?.(e, n)}
                onClick={() => onSelect(n.id)}
                onDoubleClick={() => n.children.length > 0 && toggle(n.id)}
                className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <FolderGlyph full={total(n) > 0 || n.children.length > 0} className="h-4 w-5 shrink-0" />
                <span className="truncate">{n.name}</span>
              </button>
              {canEdit && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button type="button" aria-label={tr('Действия с папкой «{{name}}»', { name: n.name })} className="grid size-6 shrink-0 place-items-center rounded-sm opacity-0 outline-none hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100">
                      <MoreHorizontal className="size-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    <MenuKind.Provider value="dropdown">{actions}</MenuKind.Provider>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="w-52">
            <ContextMenuItem onSelect={() => onSelect(n.id)}>
              <FolderOpen />
              <span className="font-semibold">{tr('Открыть')}</span>
            </ContextMenuItem>
            {canEdit && <ContextMenuSeparator />}
            <MenuKind.Provider value="context">{actions}</MenuKind.Provider>
          </ContextMenuContent>
        </ContextMenu>
        {isOpen && n.children.length > 0 && <ul role="group">{n.children.map((c) => renderNode(c, depth + 1))}</ul>}
      </li>
    )
  }

  return (
    <nav aria-label={tr('Папки документов')} className="flex w-56 shrink-0 flex-col overflow-y-auto border-r bg-card py-1.5 pl-1.5 pr-1 max-lg:hidden 2xl:w-64">
      <ul role="tree" aria-label={tr('Папки')} className="flex flex-col">
        <li role="treeitem" aria-selected={selected === 'flat'}>
          <button type="button" aria-current={selected === 'flat' ? 'true' : undefined} onClick={() => onSelect('flat')} className={cn(row, pick(selected === 'flat', 'flat'), 'w-full pl-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring')}>
            <Layers className="size-4 shrink-0 text-sky-600" aria-hidden />
            <span className="truncate">{tr('Все документы')}</span>
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">{docs.length}</span>
          </button>
        </li>
        <li aria-hidden className="mx-1.5 my-1.5 h-px bg-border" />
        <li role="treeitem" aria-expanded aria-selected={selected === 'all'}>
          <div className={cn(row, pick(selected === 'all', 'tree:root'))} {...dropTarget('tree:root', null)}>
            <span className="grid size-5 shrink-0 place-items-center text-muted-foreground">
              <ChevronDown className="size-3.5" />
            </span>
            <button type="button" aria-current={selected === 'all' ? 'true' : undefined} onClick={() => onSelect('all')} className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <FolderGlyph full className="h-4 w-5 shrink-0" />
              <span className="truncate">{tr('Документы')}</span>
            </button>
            {canEdit && (
              <button type="button" aria-label={tr('Новая папка')} title={tr('Новая папка')} onClick={() => setDlg({ type: 'create', parent: null })} className="grid size-6 shrink-0 place-items-center rounded-sm opacity-0 outline-none hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100">
                <FolderPlus className="size-4" />
              </button>
            )}
          </div>
          <ul role="group">{roots.map((r) => renderNode(r, 1))}</ul>
        </li>
      </ul>

      {folders.length === 0 && (
        <p className="px-2 pb-1 pt-2 text-xs text-muted-foreground">{canEdit ? tr('Папок пока нет. Создайте первую кнопкой «+» или загрузите папку целиком.') : tr('Папок пока нет.')}</p>
      )}

      <FolderDialogs
        projectId={projectId}
        folders={folders}
        dlg={dlg}
        onClose={() => setDlg(null)}
        onCreated={(id, parent) => {
          if (parent) setOpen((prev) => new Set(prev).add(parent))
          onSelect(id)
        }}
        onDeleted={(node) => selected === node.id && onSelect(node.parent_id ?? 'all')}
      />
    </nav>
  )
}

/** Один и тот же пункт и в правом клике, и в меню «…» */
const MenuKind = createContext<'context' | 'dropdown'>('dropdown')
function MenuItemX({ onSelect, icon: Icon, label, destructive }: { onSelect: () => void; icon: LucideIcon; label: string; destructive?: boolean }) {
  const kind = useContext(MenuKind)
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  return (
    <>
      {destructive && (kind === 'context' ? <ContextMenuSeparator /> : <DropdownMenuSeparator />)}
      <Item onSelect={onSelect} variant={destructive ? 'destructive' : undefined}>
        <Icon />
        {label}
      </Item>
    </>
  )
}
