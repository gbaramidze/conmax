import { tr } from '@/lib/tr'
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link, useCanGoBack, useRouter } from '@tanstack/react-router'
import {
  ArrowUpDown,
  BellRing,
  CheckCheck,
  ChevronDown,
  ClipboardPaste,
  ClipboardPen,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderUp,
  GitCompareArrows,
  Info,
  Link2,
  MoreHorizontal,
  PanelRight,
  PencilLine,
  Plus,
  RotateCw,
  Scissors,
  SquareDashedMousePointer,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'
import { useShowMore } from '@/components/show-more'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAuth } from '@/features/auth/auth-provider'
import { disciplinesQuery, flattenDisciplines } from '@/features/disciplines/api'
import { DOC_TYPE_LABELS, documentsQuery, searchDocumentsQuery, updateDocument, type DocumentRow } from '@/features/documents/api'
import { BulkUploadDialog, collectDropped, type Picked } from '@/features/documents/bulk-upload-dialog'
import {
  AddressBar,
  CommandButton,
  CommandSep,
  DeleteItemsDialog,
  folderKey,
  formatSize,
  isFolderKey,
  keyFromEvent,
  SORT_KEYS,
  sortItems,
  useExplorerPrefs,
  VIEWS,
  type DocView,
  type ExItem,
} from '@/features/documents/explorer'
import { DetailsPane } from '@/features/documents/explorer-details-pane'
import { DetailsHeader, itemDomId, ItemsView, type ItemHandlers, type ItemState } from '@/features/documents/explorer-items'
import { FolderDialogs, FolderPanel, FolderPickerDialog, type FolderDlg, type FolderSelection } from '@/features/documents/folder-panel'
import {
  buildFolderTree,
  createFolder,
  deleteFolder,
  DRAG_TYPE,
  folderErrorText,
  foldersQuery,
  moveDocuments,
  moveFolder,
  readDrag,
  renameFolder,
  subtreeIds,
  type DragPayload,
  type FolderNode,
} from '@/features/documents/folders-api'
import { neighborKey, useMarquee } from '@/features/documents/use-marquee'
import { UploadDocumentDialog } from '@/features/documents/upload-dialog'
import { isoToDate, downloadXlsx } from '@/features/export/xlsx'
import { flattenTree, locationsQuery } from '@/features/locations/api'
import { downloadFile } from '@/features/plans/api'
import { myPermissionsQuery, projectByCodeQuery } from '@/features/projects/api'
import { cn } from '@/lib/utils'
import { PageSkeleton } from '@/components/page-skeleton'

// Паттерн «Проводник»: документы проекта выглядят и ведут себя как папка в Windows —
// дерево слева, адресная строка, лента команд, виды значков, выделение рамкой, правый клик, Ctrl+X / Ctrl+V, F2, Delete.
export const Route = createFileRoute('/_app/projects/$code/documents')({
  validateSearch: z.object({
    loc: z.string().optional(),
    disc: z.string().optional(),
    ack: z.boolean().optional(),
    create: z.enum(['upload', 'folder']).optional().catch(undefined), // из «Создать» в верхней панели
    folder: z.string().optional().catch(undefined), // 'flat' — все документы списком, иначе id папки; пусто — корень
  }),
  loader: async ({ context: { queryClient }, params }) => {
    const project = await queryClient.ensureQueryData(projectByCodeQuery(params.code))
    if (!project) return
    await Promise.all([
      queryClient.ensureQueryData(documentsQuery(project.id)),
      queryClient.ensureQueryData(foldersQuery(project.id)),
      queryClient.ensureQueryData(disciplinesQuery(project.id)),
      queryClient.ensureQueryData(locationsQuery(project.id)),
      queryClient.ensureQueryData(myPermissionsQuery(project.id)),
    ])
  },
  pendingComponent: () => <PageSkeleton variant="list" label={tr('Загружаем документы…')} />,
  component: DocumentsPage,
})

const ALL = '__all__'

function useMedia(query: string) {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query)
      m.addEventListener('change', cb)
      return () => m.removeEventListener('change', cb)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

/** Фрагмент найденного текста: слова в «ёлочках» подсвечиваются. Текст выводится как есть, разметка из файла не исполняется. */
function Snippet({ text }: { text: string }) {
  const parts = text.split(/(«[^»]*»)/g)
  return (
    <span className="text-sm text-muted-foreground">
      {parts.map((part, i) =>
        part.startsWith('«') ? (
          <mark key={i} className="rounded bg-signal/40 px-0.5 text-foreground">
            {part.slice(1, -1)}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </span>
  )
}

const isTyping = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, textarea, select, [contenteditable="true"]')

function DocumentsPage() {
  const { code } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const router = useRouter()
  const canGoBack = useCanGoBack()
  const queryClient = useQueryClient()
  const { data: project } = useSuspenseQuery(projectByCodeQuery(code))
  const p = project!
  const { data: docs } = useSuspenseQuery(documentsQuery(p.id))
  const { data: disciplineRows } = useSuspenseQuery(disciplinesQuery(p.id))
  const { data: locations } = useSuspenseQuery(locationsQuery(p.id))
  const { data: permissions } = useSuspenseQuery(myPermissionsQuery(p.id))
  const { data: folders } = useSuspenseQuery(foldersQuery(p.id))
  const canUpload = permissions.includes('document.upload')
  const canFillForms = permissions.includes('form.create')
  const canThumbs = permissions.includes('comment.create')
  const canPublish = permissions.includes('document.publish')
  const { session } = useAuth()
  const uid = session?.user.id
  const canEditDoc = (d: DocumentRow) => canPublish || d.created_by === uid
  const canDeleteFolder = (f: { created_by: string | null }) => canUpload && (canPublish || f.created_by === uid)

  const { byId: folderById, roots: rootFolders } = useMemo(() => buildFolderTree(folders), [folders])
  const selected: FolderSelection = search.folder === 'flat' ? 'flat' : search.folder && folderById.has(search.folder) ? search.folder : 'all'
  const realFolderId = selected !== 'all' && selected !== 'flat' ? selected : null
  const currentFolder = realFolderId ? folderById.get(realFolderId) : undefined

  const prefs = useExplorerPrefs()
  const { sort } = prefs
  const narrow = useMedia('(max-width: 767px)')
  const wide = useMedia('(min-width: 1280px)')
  // на телефоне таблице тесно — показываем плиткой
  const view: DocView = narrow && prefs.view === 'details' ? 'tiles' : prefs.view

  const disciplines = useMemo(() => new Map(disciplineRows.map((d) => [d.id, d])), [disciplineRows])
  const docById = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs])
  const locationNodes = useMemo(() => flattenTree(locations), [locations])

  // ---- состояние проводника ----
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const anchor = useRef<string | null>(null)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const [kbd, setKbd] = useState(false)
  const pointerType = useRef<string>('mouse')
  const menuKey = useRef<string | null>(null)
  const [menuOn, setMenuOn] = useState<'items' | 'blank'>('blank')
  const [cut, setCut] = useState<Set<string>>(new Set())
  const [renamingKey, setRenamingKey] = useState<string | null>(null)
  const [moveOpen, setMoveOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [folderDlg, setFolderDlg] = useState<FolderDlg>(null)
  const [dropOn, setDropOn] = useState<string | null>(null)
  const [dropped, setDropped] = useState<{ files: Picked[]; folder: string | null } | null>(null)
  const [fwd, setFwd] = useState(0)
  const [query, setQuery] = useState('')
  const [type, setType] = useState(ALL)
  const [uploading, setUploading] = useState(false)
  const [folderUpload, setFolderUpload] = useState(false)
  const [uploadFolder, setUploadFolder] = useState<string | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const pendingSelect = useRef<string | null>(null)
  const typeahead = useRef({ text: '', at: 0 })
  // «Переименовать» из меню: поле имени открываем, когда меню закрылось, иначе меню вернёт фокус себе и поле закроется
  const keepMenuFocus = useRef(false)

  useEffect(() => {
    if (search.create === 'upload' && canUpload) setUploading(true)
    if (search.create === 'folder' && canUpload) setFolderUpload(true)
    if (search.create) void navigate({ search: (prev) => ({ ...prev, create: undefined }), replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.create])
  const setSearch = (patch: Partial<typeof search>) => void navigate({ search: (prev) => ({ ...prev, ...patch }) })

  // ---- что показано ----
  const disciplineIds = useMemo(() => {
    if (!search.disc) return null
    const ids = new Set([search.disc])
    for (let grew = true; grew; ) {
      grew = false
      for (const d of disciplineRows) {
        if (d.parent_id && ids.has(d.parent_id) && !ids.has(d.id)) {
          ids.add(d.id)
          grew = true
        }
      }
    }
    return ids
  }, [search.disc, disciplineRows])

  const q = query.trim().toLowerCase()
  const filterCount = (search.disc ? 1 : 0) + (search.loc ? 1 : 0) + (type !== ALL ? 1 : 0) + (search.ack ? 1 : 0)
  const filtering = !!q || filterCount > 0
  // «Все документы» и поиск показывают документы списком, без папок — как результаты поиска в проводнике
  const flat = selected === 'flat' || filtering

  const visibleDocs = useMemo(() => {
    // поиск внутри папки ищет в ней и во вложенных
    const scope = flat && currentFolder ? new Set(subtreeIds(currentFolder)) : null
    return docs.filter(
      (d) =>
        (flat ? !scope || (d.folder_id !== null && scope.has(d.folder_id)) : (d.folder_id ?? null) === realFolderId) &&
        (!q || d.title.toLowerCase().includes(q) || (d.code ?? '').toLowerCase().includes(q)) &&
        (type === ALL || d.doc_type === type) &&
        (!disciplineIds || (d.discipline_id !== null && disciplineIds.has(d.discipline_id))) &&
        (!search.loc || d.location_paths.some((l) => l === search.loc || l.startsWith(search.loc + '.'))) &&
        (!search.ack || d.ack_pending),
    )
  }, [docs, flat, currentFolder, realFolderId, q, type, disciplineIds, search.loc, search.ack])

  const { direct, totals } = useMemo(() => {
    const direct = new Map<string, number>()
    for (const d of docs) if (d.folder_id) direct.set(d.folder_id, (direct.get(d.folder_id) ?? 0) + 1)
    const totals = new Map<string, number>()
    const walk = (n: FolderNode): number => {
      const t = (direct.get(n.id) ?? 0) + n.children.reduce((s, c) => s + walk(c), 0)
      totals.set(n.id, t)
      return t
    }
    for (const r of rootFolders) walk(r)
    return { direct, totals }
  }, [docs, rootFolders])

  const siblings = currentFolder ? currentFolder.children : rootFolders
  const items: ExItem[] = useMemo(() => {
    const fItems: ExItem[] = flat
      ? []
      : siblings.map((f) => ({ kind: 'folder', key: folderKey(f.id), name: f.name, folder: f, count: totals.get(f.id) ?? 0, items: f.children.length + (direct.get(f.id) ?? 0), modified: f.created_at }))
    const dItems: ExItem[] = visibleDocs.map((d) => ({ kind: 'doc', key: d.id, name: d.title, doc: d, modified: d.updated_at, size: d.file_size }))
    return sortItems([...fItems, ...dItems], sort)
  }, [flat, siblings, totals, direct, visibleDocs, sort])
  const itemByKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items])
  const { shown, more } = useShowMore(items, 300, `${selected}|${q}|${search.disc}|${search.loc}|${type}|${search.ack}|${sort.key}|${sort.desc}`)
  const order = shown.map((i) => i.key)

  const pickedItems = [...picked].map((k) => itemByKey.get(k)).filter((i): i is ExItem => !!i)
  const pickedDocs = pickedItems.flatMap((i) => (i.kind === 'doc' ? [i.doc] : []))
  const pickedFolders = pickedItems.flatMap((i) => (i.kind === 'folder' ? [i.folder] : []))
  const single = pickedItems.length === 1 ? pickedItems[0] : null
  const pendingAck = docs.filter((d) => d.ack_pending).length

  // ---- переходы по папкам ----
  // после смены папки выделение сбрасывается; при подъёме наверх выделяется папка, из которой вышли
  useEffect(() => {
    const k = pendingSelect.current
    pendingSelect.current = null
    setPicked(k ? new Set([k]) : new Set())
    anchor.current = k
    setFocusKey(k)
    setRenamingKey(null)
    contentRef.current?.scrollTo({ top: 0 })
  }, [selected])
  const go = (f: FolderSelection, select?: string) => {
    if (f === selected) return
    pendingSelect.current = select ?? null
    setFwd(0)
    void navigate({ search: (prev) => ({ ...prev, folder: f === 'all' ? undefined : f }) })
  }
  const goUp = currentFolder ? () => go(currentFolder.parent_id ?? 'all', folderKey(currentFolder.id)) : selected === 'flat' ? () => go('all') : undefined
  const goBack = () => {
    if (!canGoBack) return
    setFwd((n) => n + 1)
    router.history.back()
  }
  const goForward = () => {
    if (fwd === 0) return
    setFwd((n) => n - 1)
    router.history.forward()
  }
  const openDoc = (id: string) => void navigate({ to: '/projects/$code/plan/$id', params: { code, id } })
  const open = (it: ExItem) => (it.kind === 'folder' ? go(it.folder.id) : openDoc(it.doc.id))

  // ---- выделение ----
  const selectOnly = (key: string) => {
    anchor.current = key
    setFocusKey(key)
    setPicked(new Set([key]))
  }
  const togglePick = (key: string) => {
    anchor.current = key
    setFocusKey(key)
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  const clearPicked = () => {
    setPicked(new Set())
    anchor.current = null
  }
  const selectRange = (key: string, add: boolean) => {
    const from = anchor.current && order.includes(anchor.current) ? anchor.current : key
    const [a, b] = [order.indexOf(from), order.indexOf(key)].sort((x, y) => x - y)
    const range = order.slice(a, b + 1)
    setFocusKey(key)
    setPicked((prev) => new Set(add ? [...prev, ...range] : range))
  }
  const selectAll = () => setPicked(new Set(order))
  const invertSelection = () => setPicked((prev) => new Set(order.filter((k) => !prev.has(k))))

  /** Щелчок как в проводнике: просто щелчок — выделить одно, Ctrl — добавить или снять, Shift — диапазон. На сенсорном экране касание открывает, а в режиме выбора — отмечает. */
  const clickItem = (e: React.MouseEvent, it: ExItem) => {
    setKbd(false)
    const touch = pointerType.current !== 'mouse'
    if (touch && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (picked.size > 0) togglePick(it.key)
      else open(it)
      return
    }
    if (e.shiftKey) return selectRange(it.key, e.ctrlKey || e.metaKey)
    if (e.ctrlKey || e.metaKey) return togglePick(it.key)
    selectOnly(it.key)
  }

  const marquee = useMarquee({
    containerRef: contentRef,
    picked,
    enabled: !renamingKey,
    onSelect: (keys) => {
      setKbd(false)
      setPicked(keys)
    },
  })

  // ---- изменения ----
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['documents', p.id] }), queryClient.invalidateQueries({ queryKey: ['document-folders', p.id] })])
  const [refreshing, setRefreshing] = useState(false)
  const reload = async () => {
    setRefreshing(true)
    await refresh()
    setRefreshing(false)
  }
  const move = useMutation({
    mutationFn: async ({ docIds, folderIds, folder }: { docIds: string[]; folderIds: string[]; folder: string | null }) => {
      let n = docIds.length > 0 ? await moveDocuments(docIds, folder) : 0
      for (const id of folderIds) {
        await moveFolder(id, folder)
        n++
      }
      return n
    },
    onSuccess: async (n, v) => {
      await refresh()
      setCut(new Set())
      setMoveOpen(false)
      const length = v.docIds.length + v.folderIds.length
      const name = v.folder ? (folderById.get(v.folder)?.name ?? '') : tr('Документы')
      toast.success(n === length ? tr('Перенесено в «{{name}}»: {{n}}', { name, n }) : tr('Перенесено: {{n}} из {{length}} (остальные вы менять не вправе)', { n, length }))
    },
    onError: async (e) => {
      await refresh()
      toast.error(folderErrorText(e, tr('Не удалось перенести документы.')))
    },
  })
  /** Перенос в папку: папку нельзя положить в саму себя или во вложенную, а то, что уже лежит там, не трогаем. */
  const moveTo = (payload: DragPayload, folder: string | null) => {
    if (!canUpload) return
    let cycle = false
    const folderIds = payload.folders.filter((id) => {
      const n = folderById.get(id)
      if (!n) return false
      if (folder && subtreeIds(n).includes(folder)) {
        if (folder !== id) cycle = true
        return false
      }
      return (n.parent_id ?? null) !== folder
    })
    const docIds = payload.docs.filter((id) => docById.has(id) && (docById.get(id)!.folder_id ?? null) !== folder)
    if (folderIds.length + docIds.length === 0) {
      if (cycle) toast.error(tr('Папку нельзя поместить в саму себя или в свою вложенную.'))
      return
    }
    move.mutate({ docIds, folderIds, folder })
  }
  const keysToPayload = (keys: Iterable<string>): DragPayload => {
    const list = [...keys]
    return { docs: list.filter((k) => !isFolderKey(k)), folders: list.filter(isFolderKey).map((k) => k.slice(2)) }
  }

  const deletableDocs = pickedDocs.filter(canEditDoc)
  const deletableFolders = pickedFolders.filter(canDeleteFolder)
  const canDelete = deletableDocs.length + deletableFolders.length > 0
  const remove = useMutation({
    mutationFn: async () => {
      let n = 0
      for (const d of deletableDocs) {
        await updateDocument(d.id, { deleted_at: new Date().toISOString() })
        n++
      }
      for (const f of deletableFolders) {
        await deleteFolder(f.id)
        n++
      }
      return n
    },
    onSuccess: async (n) => {
      await refresh()
      clearPicked()
      setDeleteOpen(false)
      toast.success(tr('Удалено: {{n}}', { n }))
      contentRef.current?.focus()
    },
    onError: async () => {
      await refresh()
      toast.error(tr('Удалить удалось не всё. Обновите страницу и попробуйте ещё раз.'))
    },
  })

  const canRename = (it: ExItem | null) => !!it && (it.kind === 'folder' ? canUpload : canEditDoc(it.doc))
  const rename = useMutation({
    mutationFn: ({ it, name }: { it: ExItem; name: string }) => (it.kind === 'folder' ? renameFolder(it.folder.id, name) : updateDocument(it.doc.id, { title: name })),
    onSuccess: () => refresh(),
    onError: (e) => toast.error(folderErrorText(e, tr('Не удалось переименовать.'))),
  })
  const startRename = () => {
    if (single && canRename(single)) setRenamingKey(single.key)
  }

  /** Новая папка создаётся сразу с именем «Новая папка» и открывается для переименования — как в Windows. */
  const newFolder = useMutation({
    mutationFn: async () => {
      const base = tr('Новая папка')
      const taken = new Set(siblings.map((f) => f.name.toLowerCase()))
      let name = base
      for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} (${i})`
      return createFolder(p.id, realFolderId, name)
    },
    onSuccess: async (id) => {
      await refresh()
      const k = folderKey(id)
      selectOnly(k)
      setRenamingKey(k)
    },
    onError: (e) => toast.error(folderErrorText(e, tr('Не удалось создать папку.'))),
  })
  const createFolderHere = () => {
    if (!canUpload) return
    if (flat) setFolderDlg({ type: 'create', parent: realFolderId })
    else newFolder.mutate()
  }

  // ---- буфер обмена ----
  const cutSelected = () => {
    if (!canUpload || picked.size === 0) return
    setCut(new Set(picked))
    toast(tr('Вырезано: {{n}}. Откройте нужную папку и нажмите «Вставить» (Ctrl+V).', { n: picked.size }))
  }
  const canPasteHere = canUpload && cut.size > 0 && !flat
  const paste = (folder: string | null) => cut.size > 0 && moveTo(keysToPayload(cut), folder)
  const copyLinks = async () => {
    if (pickedDocs.length === 0) return
    const urls = pickedDocs.map((d) => `${window.location.origin}/projects/${code}/plan/${d.id}`)
    try {
      await navigator.clipboard.writeText(urls.join('\n'))
      toast.success(urls.length > 1 ? tr('Ссылки скопированы: {{n}}', { n: urls.length }) : tr('Ссылка на документ скопирована'))
    } catch {
      toast.error(tr('Не удалось скопировать ссылку.'))
    }
  }

  const download = async (list: DocumentRow[]) => {
    for (const d of list) {
      if (!d.storage_key) continue
      try {
        await downloadFile(d.storage_key, d.file_name)
      } catch {
        toast.error(tr('Не удалось скачать «{{title}}».', { title: d.title }))
      }
    }
  }
  const canDownload = pickedFolders.length === 0 && pickedDocs.some((d) => d.storage_key)
  // сравнение двух документов: у каждого берём действующую версию (а если её нет — последнюю, доступную пользователю)
  const canCompare = pickedDocs.length === 2 && pickedFolders.length === 0
  const compareSelected = () => {
    const [a, b] = pickedDocs
    const va = a?.current_version_id ?? a?.latest_version_id
    const vb = b?.current_version_id ?? b?.latest_version_id
    if (!va || !vb) return void toast.error(tr('У одного из документов нет версии, которую можно сравнить.'))
    void navigate({ to: '/projects/$code/compare', params: { code }, search: { a: va, b: vb } })
  }
  const exportExcel = () =>
    void downloadXlsx(tr('Документы {{code}}', { code: p.code }), {
      name: tr('Документы'),
      headers: [tr('Шифр'), tr('Название'), tr('Тип'), tr('Направление'), tr('Места'), tr('Ревизия'), tr('Выпущен'), tr('Версий'), tr('Видимость'), tr('Файл'), tr('Папка')],
      rows: visibleDocs.map((d) => [
        d.code ?? '',
        d.title,
        DOC_TYPE_LABELS[d.doc_type],
        d.discipline_id ? (disciplines.get(d.discipline_id)?.code ?? '') : '',
        d.location_paths.join(', '),
        d.current_revision ?? '',
        isoToDate(d.published_at),
        d.versions,
        d.visibility === 'external' ? tr('подрядчикам и заказчику') : tr('команде'),
        d.file_name ?? '',
        d.folder_id ? (folderById.get(d.folder_id)?.path ?? '') : '',
      ]),
    })

  // ---- перетаскивание ----
  const startDrag = (e: React.DragEvent, it: ExItem) => {
    const keys = picked.has(it.key) ? [...picked] : [it.key]
    if (!picked.has(it.key)) selectOnly(it.key)
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(keysToPayload(keys)))
    e.dataTransfer.effectAllowed = 'move'
    if (keys.length > 1) {
      // несколько элементов — тянем табличку с их числом, как в проводнике
      const ghost = document.createElement('div')
      ghost.textContent = tr('Элементов: {{n}}', { n: keys.length })
      ghost.style.cssText = 'position:fixed;top:-100px;left:0;padding:4px 10px;border-radius:6px;background:#0284c7;color:#fff;font:500 13px system-ui'
      document.body.appendChild(ghost)
      e.dataTransfer.setDragImage(ghost, -8, -8)
      setTimeout(() => ghost.remove())
    }
  }
  const dragFolderFromTree = (e: React.DragEvent, node: FolderNode) => {
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ docs: [], folders: [node.id] } satisfies DragPayload))
    e.dataTransfer.effectAllowed = 'move'
  }
  const dropFiles = async (dt: DataTransfer, folder: string | null) => {
    try {
      const files = await collectDropped(dt.items)
      if (files.length === 0) return void toast.error(tr('В перетащенном нет файлов.'))
      setDropped({ files, folder })
    } catch {
      toast.error(tr('Не удалось прочитать перетащенное. Загрузите кнопкой «Создать».'))
    }
  }
  /** Сюда можно бросить документы и папки этой страницы, а также файлы и папки с компьютера. */
  const dropTarget = (key: string, folder: string | null): React.HTMLAttributes<HTMLElement> =>
    canUpload
      ? {
          onDragOver: (e) => {
            const t = e.dataTransfer.types
            const internal = t.includes(DRAG_TYPE)
            if (!internal && !t.includes('Files')) return
            e.preventDefault()
            e.stopPropagation()
            e.dataTransfer.dropEffect = internal ? 'move' : 'copy'
            setDropOn(key)
          },
          onDragLeave: (e) => {
            if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
            setDropOn((cur) => (cur === key ? null : cur))
          },
          onDrop: (e) => {
            e.preventDefault()
            e.stopPropagation()
            setDropOn(null)
            const payload = readDrag(e.dataTransfer)
            if (payload) moveTo(payload, folder)
            else if (e.dataTransfer.types.includes('Files')) void dropFiles(e.dataTransfer, folder)
          },
        }
      : {}
  const here = flat ? null : realFolderId
  const contentDrop = dropTarget('content', here)

  // ---- клавиатура ----
  useEffect(() => {
    if (!kbd || !focusKey) return
    document.getElementById(itemDomId(focusKey))?.scrollIntoView({ block: 'nearest' })
  }, [focusKey, kbd])
  useEffect(() => {
    if (renamingKey) document.getElementById(itemDomId(renamingKey))?.scrollIntoView({ block: 'nearest' })
  }, [renamingKey])

  const moveFocus = (key: string, shift: boolean, ctrl: boolean) => {
    setKbd(true)
    if (shift) return selectRange(key, ctrl)
    if (ctrl) return setFocusKey(key)
    selectOnly(key)
  }
  const onContentKeyDown = (e: React.KeyboardEvent) => {
    if (renamingKey || isTyping(e.target)) return
    const ctrl = e.ctrlKey || e.metaKey
    const k = e.key
    const dirs: Record<string, 'up' | 'down' | 'left' | 'right'> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
    if (dirs[k] && !e.altKey) {
      e.preventDefault()
      const next = contentRef.current && neighborKey(contentRef.current, focusKey && order.includes(focusKey) ? focusKey : null, dirs[k])
      if (next) moveFocus(next, e.shiftKey, ctrl)
    } else if ((k === 'Home' || k === 'End') && order.length > 0) {
      e.preventDefault()
      moveFocus(k === 'Home' ? order[0] : order[order.length - 1], e.shiftKey, ctrl)
    } else if (k === 'Enter') {
      e.preventDefault()
      if (e.altKey) {
        if (single) prefs.setPane(true)
        return
      }
      const it = (focusKey && picked.has(focusKey) && itemByKey.get(focusKey)) || pickedItems[0]
      if (it) open(it)
    } else if (k === ' ' && focusKey) {
      e.preventDefault()
      setKbd(true)
      if (ctrl) togglePick(focusKey)
      else selectOnly(focusKey)
    } else if (ctrl && k.toLowerCase() === 'a') {
      e.preventDefault()
      selectAll()
    } else if (ctrl && k.toLowerCase() === 'x') {
      e.preventDefault()
      cutSelected()
    } else if (ctrl && k.toLowerCase() === 'c') {
      e.preventDefault()
      void copyLinks()
    } else if (ctrl && k.toLowerCase() === 'v') {
      e.preventDefault()
      if (canPasteHere) paste(here)
    } else if (k === 'Delete') {
      e.preventDefault()
      if (canDelete) setDeleteOpen(true)
    } else if (k === 'F2') {
      e.preventDefault()
      startRename()
    } else if (k === 'Escape') {
      if (cut.size > 0) setCut(new Set())
      else clearPicked()
    } else if (k.length === 1 && !ctrl && !e.altKey && k.trim()) {
      // набор первых букв переходит к элементу с таким именем
      const now = Date.now()
      const t = typeahead.current
      t.text = now - t.at < 900 ? t.text + k.toLowerCase() : k.toLowerCase()
      t.at = now
      const start = focusKey ? order.indexOf(focusKey) : -1
      const from = t.text.length === 1 ? start + 1 : Math.max(start, 0)
      const rotated = [...order.slice(from), ...order.slice(0, from)]
      const hit = rotated.find((key) => itemByKey.get(key)?.name.toLowerCase().startsWith(t.text))
      if (hit) moveFocus(hit, false, false)
    }
  }
  /** Клавиши всего окна: переходы, обновление, новая папка. */
  const onWindowKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'F5') {
      e.preventDefault()
      void reload()
      return
    }
    if (isTyping(e.target) || renamingKey) return
    if (e.altKey && e.key === 'ArrowLeft') {
      e.preventDefault()
      goBack()
    } else if (e.altKey && e.key === 'ArrowRight') {
      e.preventDefault()
      goForward()
    } else if ((e.altKey && e.key === 'ArrowUp') || e.key === 'Backspace') {
      e.preventDefault()
      goUp?.()
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
      e.preventDefault()
      createFolderHere()
    }
  }

  // ---- контекстное меню ----
  // Правый щелчок (или долгое касание): по невыделенному элементу — выделить только его, по пустому месту — снять выделение.
  // Клавиша меню на клавиатуре открывает меню для выделенного.
  const onContextMenuCapture = (e: React.MouseEvent) => {
    const fromKeyboard = e.button === 0 && e.target === contentRef.current
    menuKey.current = keyFromEvent(e) ?? (fromKeyboard && picked.size > 0 ? (focusKey && picked.has(focusKey) ? focusKey : [...picked][0]) : null)
  }
  const onMenuOpenChange = (isOpen: boolean) => {
    if (!isOpen) return
    const key = menuKey.current
    setRenamingKey(null)
    if (key) {
      if (!picked.has(key)) selectOnly(key)
      setMenuOn('items')
    } else {
      clearPicked()
      setMenuOn('blank')
    }
  }

  // поиск по тексту внутри файлов: запрос уходит на сервер после паузы в наборе
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 400)
    return () => clearTimeout(t)
  }, [query])
  const { data: hits } = useQuery(searchDocumentsQuery(p.id, debounced))

  const crumbs: FolderNode[] = []
  for (let cur = currentFolder; cur; cur = cur.parent_id ? folderById.get(cur.parent_id) : undefined) crumbs.unshift(cur)
  const placeName = currentFolder?.name ?? (selected === 'flat' ? tr('Все документы') : tr('Документы'))
  const crumbExtra = filtering ? tr('Результаты поиска') : selected === 'flat' ? tr('Все документы') : undefined
  const pickedSize = pickedDocs.reduce((s, d) => s + (d.file_size ?? 0), 0)

  const itemState: ItemState = {
    picked,
    focusKey,
    cut,
    renamingKey,
    dropOn,
    canThumbs,
    canDrag: canUpload && !narrow,
    showFocus: kbd,
    locationOf: (it) => (flat && it.kind === 'doc' ? (it.doc.folder_id ? folderById.get(it.doc.folder_id)?.path : tr('Документы')) : undefined),
  }
  const handlers: ItemHandlers = {
    onClick: clickItem,
    onOpen: open,
    onToggle: (it) => togglePick(it.key),
    onDragStart: startDrag,
    dropProps: (it) => (it.kind === 'folder' ? dropTarget(it.key, it.folder.id) : {}),
    onRename: (it, name) => {
      setRenamingKey(null)
      rename.mutate({ it, name })
      contentRef.current?.focus()
    },
    onRenameCancel: () => {
      setRenamingKey(null)
      contentRef.current?.focus()
    },
  }

  const viewRadio = (Group: typeof DropdownMenuRadioGroup | typeof ContextMenuRadioGroup, Item: typeof DropdownMenuRadioItem | typeof ContextMenuRadioItem) => (
    <Group value={prefs.view} onValueChange={(v: string) => prefs.setView(v as DocView)}>
      {VIEWS.map((v) => (
        <Item key={v.value} value={v.value}>
          <v.icon />
          {v.label}
        </Item>
      ))}
    </Group>
  )
  const sortRadio = (Group: typeof DropdownMenuRadioGroup | typeof ContextMenuRadioGroup, Item: typeof DropdownMenuRadioItem | typeof ContextMenuRadioItem, Sep: typeof DropdownMenuSeparator | typeof ContextMenuSeparator) => (
    <>
      <Group value={sort.key} onValueChange={(v: string) => prefs.setSort({ ...sort, key: v as typeof sort.key })}>
        {SORT_KEYS.map((s) => (
          <Item key={s.value} value={s.value}>
            {s.label}
          </Item>
        ))}
      </Group>
      <Sep />
      <Group value={sort.desc ? 'desc' : 'asc'} onValueChange={(v: string) => prefs.setSort({ ...sort, desc: v === 'desc' })}>
        <Item value="asc">{tr('По возрастанию')}</Item>
        <Item value="desc">{tr('По убыванию')}</Item>
      </Group>
    </>
  )
  const disciplineList = flattenDisciplines(disciplineRows)
  const currentView = VIEWS.find((v) => v.value === prefs.view)!
  const DetailsIcon = VIEWS.find((v) => v.value === 'details')!.icon
  const LargeIcon = VIEWS.find((v) => v.value === 'large')!.icon

  return (
    <div className="flex flex-col lg:h-[calc(100svh-3.5rem)]">
      {pendingAck > 0 && !search.ack && (
        <button
          type="button"
          onClick={() => setSearch({ ack: true })}
          className="flex min-h-10 shrink-0 items-center gap-3 border-b border-amber-500/40 bg-amber-500/10 px-4 text-left text-sm"
        >
          <BellRing className="size-4 text-amber-800 dark:text-amber-300" aria-hidden />
          <span className="flex-1 font-medium">
            {tr('Ждут вашего ознакомления:')} {pendingAck}
          </span>
          <span className="text-muted-foreground">{tr('Показать')}</span>
        </button>
      )}

      <div className="flex min-h-[32rem] flex-1 flex-col overflow-hidden bg-card max-lg:border-b lg:min-h-0" onKeyDown={onWindowKeyDown}>
        <AddressBar
          crumbs={crumbs}
          rootLabel={tr('Документы')}
          extra={crumbExtra}
          onRoot={() => go('all')}
          onCrumb={(id) => go(id)}
          crumbDrop={(folder) => dropTarget(`crumb:${folder ?? 'root'}`, folder)}
          dropOn={dropOn?.startsWith('crumb:') ? dropOn.slice(6) : null}
          canBack={canGoBack}
          canForward={fwd > 0}
          onBack={goBack}
          onForward={goForward}
          onUp={goUp}
          onRefresh={() => void reload()}
          refreshing={refreshing}
          query={query}
          onQuery={setQuery}
          searchLabel={tr('Поиск: {{place}}', { place: placeName })}
        />

        {/* лента команд */}
        <div role="toolbar" aria-label={tr('Команды')} className="flex items-center gap-0.5 overflow-x-auto border-b px-2 py-1 [scrollbar-width:none]">
          {canUpload && (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" size="sm" className="h-8 gap-1.5 px-2.5">
                    <Plus />
                    {tr('Создать')}
                    <ChevronDown className="opacity-70" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-60">
                  <DropdownMenuItem onSelect={createFolderHere}>
                    <FolderPlus />
                    {tr('Папку')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      setUploadFolder(here)
                      setUploading(true)
                    }}
                  >
                    <Upload />
                    {tr('Загрузить документ')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setFolderUpload(true)}>
                    <FolderUp />
                    {tr('Загрузить папку или файлы')}
                  </DropdownMenuItem>
                  {canFillForms && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => void navigate({ to: '/projects/$code/forms', params: { code }, search: {} })}>
                        <ClipboardPen />
                        {tr('Заполнить форму')}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              <CommandSep />
              <CommandButton icon={Scissors} label={tr('Вырезать')} hint={tr('Вырезать (Ctrl+X)')} disabled={picked.size === 0} onClick={cutSelected} />
            </>
          )}
          <CommandButton icon={Link2} label={tr('Копировать ссылку')} hint={tr('Копировать ссылку (Ctrl+C)')} disabled={pickedDocs.length === 0} onClick={() => void copyLinks()} />
          {canUpload && <CommandButton icon={ClipboardPaste} label={tr('Вставить')} hint={tr('Вставить (Ctrl+V)')} disabled={!canPasteHere} onClick={() => paste(here)} />}
          <CommandButton icon={PencilLine} label={tr('Переименовать')} hint={tr('Переименовать (F2)')} disabled={!canRename(single)} onClick={startRename} />
          <CommandButton icon={Download} label={tr('Скачать')} disabled={!canDownload} onClick={() => void download(pickedDocs)} />
          <CommandButton icon={Trash2} label={tr('Удалить')} hint={tr('Удалить (Delete)')} disabled={!canDelete} onClick={() => setDeleteOpen(true)} />
          <CommandSep />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 px-2 font-normal" aria-label={tr('Сортировка')}>
                <ArrowUpDown />
                <span className="max-lg:sr-only">{tr('Сортировка')}</span>
                <ChevronDown className="opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              {sortRadio(DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator)}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 px-2 font-normal" aria-label={tr('Вид')}>
                <currentView.icon />
                <span className="max-lg:sr-only">{tr('Вид')}</span>
                <ChevronDown className="opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              {viewRadio(DropdownMenuRadioGroup, DropdownMenuRadioItem)}
              {wide && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuCheckboxItem checked={prefs.pane} onCheckedChange={(v) => prefs.setPane(!!v)}>
                    {tr('Область сведений')}
                  </DropdownMenuCheckboxItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className={cn('h-8 gap-1.5 px-2 font-normal', filterCount > 0 && 'bg-sky-500/15')} aria-label={tr('Фильтр')}>
                <Filter />
                <span className="max-lg:sr-only">{tr('Фильтр')}</span>
                {filterCount > 0 && <span className="rounded-full bg-sky-600 px-1.5 text-[11px] font-semibold leading-4 text-white">{filterCount}</span>}
                <ChevronDown className="opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  {tr('Направление')}
                  <span className="ml-auto truncate pl-2 text-xs text-muted-foreground">{search.disc ? (disciplines.get(search.disc)?.code ?? '') : tr('все')}</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-80 w-64 overflow-y-auto">
                  <DropdownMenuRadioGroup value={search.disc ?? ALL} onValueChange={(v) => setSearch({ disc: v === ALL ? undefined : v })}>
                    <DropdownMenuRadioItem value={ALL}>{tr('Все направления')}</DropdownMenuRadioItem>
                    {disciplineList.map((d) => (
                      <DropdownMenuRadioItem key={d.id} value={d.id}>
                        <span style={{ paddingLeft: d.depth * 12 }}>
                          <span className="ident text-muted-foreground">{d.code}</span> {d.name}
                        </span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  {tr('Место')}
                  <span className="ident ml-auto truncate pl-2 text-xs text-muted-foreground">{search.loc ?? tr('вся площадка')}</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-80 w-64 overflow-y-auto">
                  <DropdownMenuRadioGroup value={search.loc ?? ALL} onValueChange={(v) => setSearch({ loc: v === ALL ? undefined : v })}>
                    <DropdownMenuRadioItem value={ALL}>{tr('Вся площадка')}</DropdownMenuRadioItem>
                    {locationNodes
                      .filter((n) => n.kind !== 'room')
                      .map((n) => (
                        <DropdownMenuRadioItem key={n.id} value={n.path}>
                          <span style={{ paddingLeft: n.depth * 12 }}>
                            <span className="ident text-muted-foreground">{n.code}</span> {n.name}
                          </span>
                        </DropdownMenuRadioItem>
                      ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  {tr('Тип документа')}
                  <span className="ml-auto truncate pl-2 text-xs text-muted-foreground">{type === ALL ? tr('все') : DOC_TYPE_LABELS[type as keyof typeof DOC_TYPE_LABELS]}</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-52">
                  <DropdownMenuRadioGroup value={type} onValueChange={setType}>
                    <DropdownMenuRadioItem value={ALL}>{tr('Все типы')}</DropdownMenuRadioItem>
                    {Object.entries(DOC_TYPE_LABELS).map(([value, label]) => (
                      <DropdownMenuRadioItem key={value} value={value}>
                        {label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuCheckboxItem checked={!!search.ack} onCheckedChange={(v) => setSearch({ ack: v ? true : undefined })}>
                {tr('Только ждущие ознакомления')}
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={filterCount === 0}
                onSelect={() => {
                  setType(ALL)
                  setSearch({ disc: undefined, loc: undefined, ack: undefined })
                }}
              >
                <X />
                {tr('Сбросить фильтры')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <CommandSep />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={tr('Ещё')} title={tr('Ещё')}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-60">
              <DropdownMenuItem disabled={order.length === 0} onSelect={selectAll}>
                <CheckCheck />
                {tr('Выделить всё')}
                <DropdownMenuShortcut>Ctrl+A</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={picked.size === 0} onSelect={clearPicked}>
                <X />
                {tr('Снять выделение')}
                <DropdownMenuShortcut>Esc</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={order.length === 0} onSelect={invertSelection}>
                <SquareDashedMousePointer />
                {tr('Обратить выделение')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!canCompare} onSelect={compareSelected}>
                <GitCompareArrows />
                {tr('Сравнить два документа')}
              </DropdownMenuItem>
              {canUpload && (
                <DropdownMenuItem disabled={picked.size === 0} onSelect={() => setMoveOpen(true)}>
                  <FolderInput />
                  {tr('Переместить в папку…')}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={visibleDocs.length === 0} onSelect={exportExcel}>
                <FileSpreadsheet />
                {tr('Выгрузить в Excel')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{tr('Выделяйте рамкой мышью, Ctrl и Shift — как в Windows. Правая кнопка — все действия.')}</DropdownMenuLabel>
            </DropdownMenuContent>
          </DropdownMenu>
          {wide && (
            <Button type="button" variant="ghost" size="sm" aria-pressed={prefs.pane} className={cn('ml-auto h-8 gap-1.5 px-2 font-normal', prefs.pane && 'bg-sky-500/15')} onClick={() => prefs.setPane(!prefs.pane)}>
              <PanelRight />
              {tr('Сведения')}
            </Button>
          )}
        </div>

        {filterCount > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b bg-sky-500/5 px-3 py-1.5 text-xs">
            <span className="text-muted-foreground">{tr('Отобрано:')}</span>
            {search.disc && <FilterChip label={`${tr('Направление')}: ${disciplines.get(search.disc)?.code ?? ''}`} onClear={() => setSearch({ disc: undefined })} />}
            {search.loc && <FilterChip label={`${tr('Место')}: ${search.loc}`} onClear={() => setSearch({ loc: undefined })} />}
            {type !== ALL && <FilterChip label={`${tr('Тип')}: ${DOC_TYPE_LABELS[type as keyof typeof DOC_TYPE_LABELS]}`} onClear={() => setType(ALL)} />}
            {search.ack && <FilterChip label={tr('Ждут ознакомления')} onClear={() => setSearch({ ack: undefined })} />}
          </div>
        )}

        <div className="flex min-h-0 flex-1">
          <FolderPanel
            projectId={p.id}
            folders={folders}
            docs={docs}
            selected={selected}
            onSelect={(f) => go(f)}
            canEdit={canUpload}
            canPublish={canPublish}
            dropTarget={dropTarget}
            dropOn={dropOn}
            onDragFolder={dragFolderFromTree}
          />

          <div className="@container/ex flex min-w-0 flex-1 flex-col">
            {view === 'details' && items.length > 0 && <DetailsHeader sort={sort} onSort={prefs.setSort} showLocation={flat} />}
            <ContextMenu onOpenChange={onMenuOpenChange}>
              <ContextMenuTrigger asChild>
                <div
                  ref={contentRef}
                  role="listbox"
                  tabIndex={0}
                  aria-multiselectable
                  aria-label={tr('Папки и документы: {{place}}', { place: placeName })}
                  aria-activedescendant={focusKey && itemByKey.has(focusKey) ? itemDomId(focusKey) : undefined}
                  className={cn('relative min-h-0 flex-1 select-none overflow-auto outline-none max-lg:min-h-80', dropOn === 'content' && 'bg-sky-500/5 ring-2 ring-inset ring-sky-500/60')}
                  onPointerDown={(e) => {
                    pointerType.current = e.pointerType
                    menuKey.current = keyFromEvent(e)
                    if (e.pointerType === 'mouse') setKbd(false)
                    marquee.onPointerDown(e)
                  }}
                  onContextMenu={onContextMenuCapture}
                  onKeyDown={onContentKeyDown}
                  {...contentDrop}
                >
                  {q.length >= 3 && hits && hits.length > 0 && (
                    <section className="m-2 flex flex-col gap-1.5" aria-label={tr('Найдено в тексте документов')} data-no-marquee>
                      <h2 className="px-1 text-xs font-semibold text-muted-foreground">
                        {tr('Найдено в тексте документов:')} {hits.length}
                      </h2>
                      <ul className="flex flex-col divide-y overflow-hidden rounded-md border">
                        {hits.map((h) => {
                          const d = docById.get(h.document_id)
                          if (!d) return null
                          return (
                            <li key={h.version_id}>
                              <Link to="/projects/$code/plan/$id" params={{ code, id: d.id }} search={{ q: debounced.trim() }} className="flex flex-col gap-0.5 px-3 py-2 hover:bg-sky-500/10">
                                <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                                  {d.title}
                                  {d.code && <span className="ident text-xs font-normal text-muted-foreground">{d.code}</span>}
                                  {h.revision && <span className="ident rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">{h.revision}</span>}
                                </span>
                                <Snippet text={h.snippet} />
                              </Link>
                            </li>
                          )
                        })}
                      </ul>
                    </section>
                  )}

                  {items.length === 0 ? (
                    <div className="grid min-h-48 place-items-center p-6 text-center text-sm text-muted-foreground">
                      <p className="max-w-sm">
                        {docs.length === 0 && folders.length === 0
                          ? canUpload
                            ? tr('Документов пока нет. Перетащите сюда файлы или папку с компьютера либо нажмите «Создать».')
                            : tr('Документов пока нет.')
                          : filtering
                            ? tr('Ничего не найдено. Измените запрос или сбросьте фильтры.')
                            : canUpload
                              ? tr('Эта папка пуста. Перетащите сюда файлы с компьютера или щёлкните правой кнопкой.')
                              : tr('Эта папка пуста.')}
                      </p>
                    </div>
                  ) : (
                    <ItemsView view={view} items={shown} s={itemState} h={handlers} showLocation={flat} />
                  )}
                  {more && (
                    <div className="flex justify-center p-3" data-no-marquee>
                      {more}
                    </div>
                  )}
                  {marquee.rect && (
                    <div
                      aria-hidden
                      className="pointer-events-none absolute z-20 border border-sky-500 bg-sky-500/15"
                      style={{ left: marquee.rect.left, top: marquee.rect.top, width: marquee.rect.width, height: marquee.rect.height }}
                    />
                  )}
                  {dropOn === 'content' && (
                    <div className="pointer-events-none sticky bottom-3 z-20 mx-auto mb-3 w-fit rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white shadow-lg">
                      {tr('Отпустите, чтобы положить в «{{place}}»', { place: flat ? tr('Документы') : placeName })}
                    </div>
                  )}
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent
                className="w-64"
                onCloseAutoFocus={(e) => {
                  if (!keepMenuFocus.current) return
                  keepMenuFocus.current = false
                  e.preventDefault()
                  startRename()
                }}
              >
                {menuOn === 'items' && picked.size > 0 ? (
                  <>
                    {single && (
                      <ContextMenuItem onSelect={() => open(single)}>
                        <FolderOpen />
                        <span className="font-semibold">{tr('Открыть')}</span>
                        <ContextMenuShortcut>Enter</ContextMenuShortcut>
                      </ContextMenuItem>
                    )}
                    {single?.kind === 'doc' && (
                      <ContextMenuItem asChild>
                        <Link to="/projects/$code/plan/$id" params={{ code, id: single.doc.id }} target="_blank" rel="noopener">
                          <ExternalLink />
                          {tr('Открыть в новой вкладке')}
                        </Link>
                      </ContextMenuItem>
                    )}
                    {canDownload && (
                      <ContextMenuItem onSelect={() => void download(pickedDocs)}>
                        <Download />
                        {pickedDocs.length > 1 ? tr('Скачать ({{n}})', { n: pickedDocs.length }) : tr('Скачать')}
                      </ContextMenuItem>
                    )}
                    {canCompare && (
                      <ContextMenuItem onSelect={compareSelected}>
                        <GitCompareArrows />
                        {tr('Сравнить')}
                      </ContextMenuItem>
                    )}
                    <ContextMenuSeparator />
                    {canUpload && (
                      <ContextMenuItem onSelect={cutSelected}>
                        <Scissors />
                        {tr('Вырезать')}
                        <ContextMenuShortcut>Ctrl+X</ContextMenuShortcut>
                      </ContextMenuItem>
                    )}
                    {pickedDocs.length > 0 && (
                      <ContextMenuItem onSelect={() => void copyLinks()}>
                        <Link2 />
                        {tr('Копировать ссылку')}
                        <ContextMenuShortcut>Ctrl+C</ContextMenuShortcut>
                      </ContextMenuItem>
                    )}
                    {single?.kind === 'folder' && canUpload && cut.size > 0 && (
                      <ContextMenuItem onSelect={() => paste(single.folder.id)}>
                        <ClipboardPaste />
                        {tr('Вставить в папку')}
                      </ContextMenuItem>
                    )}
                    {(canUpload || canRename(single)) && <ContextMenuSeparator />}
                    {single?.kind === 'folder' && canUpload && (
                      <ContextMenuItem onSelect={() => setFolderDlg({ type: 'create', parent: single.folder.id })}>
                        <FolderPlus />
                        {tr('Новая подпапка')}
                      </ContextMenuItem>
                    )}
                    {canRename(single) && (
                      <ContextMenuItem
                        onSelect={() => {
                          keepMenuFocus.current = true
                        }}
                      >
                        <PencilLine />
                        {tr('Переименовать')}
                        <ContextMenuShortcut>F2</ContextMenuShortcut>
                      </ContextMenuItem>
                    )}
                    {canUpload && (
                      <ContextMenuItem onSelect={() => setMoveOpen(true)}>
                        <FolderInput />
                        {tr('Переместить в папку…')}
                      </ContextMenuItem>
                    )}
                    {canDelete && (
                      <ContextMenuItem variant="destructive" onSelect={() => setDeleteOpen(true)}>
                        <Trash2 />
                        {picked.size > 1 ? tr('Удалить ({{n}})', { n: deletableDocs.length + deletableFolders.length }) : tr('Удалить')}
                        <ContextMenuShortcut>Del</ContextMenuShortcut>
                      </ContextMenuItem>
                    )}
                    {wide && single && (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuItem onSelect={() => prefs.setPane(true)}>
                          <Info />
                          {tr('Свойства')}
                          <ContextMenuShortcut>Alt+Enter</ContextMenuShortcut>
                        </ContextMenuItem>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <ContextMenuSub>
                      <ContextMenuSubTrigger>
                        <currentView.icon />
                        {tr('Вид')}
                      </ContextMenuSubTrigger>
                      <ContextMenuSubContent className="w-52">{viewRadio(ContextMenuRadioGroup, ContextMenuRadioItem)}</ContextMenuSubContent>
                    </ContextMenuSub>
                    <ContextMenuSub>
                      <ContextMenuSubTrigger>
                        <ArrowUpDown />
                        {tr('Сортировка')}
                      </ContextMenuSubTrigger>
                      <ContextMenuSubContent className="w-52">{sortRadio(ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSeparator)}</ContextMenuSubContent>
                    </ContextMenuSub>
                    <ContextMenuItem onSelect={() => void reload()}>
                      <RotateCw />
                      {tr('Обновить')}
                      <ContextMenuShortcut>F5</ContextMenuShortcut>
                    </ContextMenuItem>
                    {canUpload && (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuItem disabled={!canPasteHere} onSelect={() => paste(here)}>
                          <ClipboardPaste />
                          {tr('Вставить')}
                          <ContextMenuShortcut>Ctrl+V</ContextMenuShortcut>
                        </ContextMenuItem>
                        <ContextMenuSeparator />
                        <ContextMenuSub>
                          <ContextMenuSubTrigger>
                            <Plus />
                            {tr('Создать')}
                          </ContextMenuSubTrigger>
                          <ContextMenuSubContent className="w-60">
                            <ContextMenuItem onSelect={createFolderHere}>
                              <FolderPlus />
                              {tr('Папку')}
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                            <ContextMenuItem
                              onSelect={() => {
                                setUploadFolder(here)
                                setUploading(true)
                              }}
                            >
                              <Upload />
                              {tr('Загрузить документ')}
                            </ContextMenuItem>
                            <ContextMenuItem onSelect={() => setFolderUpload(true)}>
                              <FolderUp />
                              {tr('Загрузить папку или файлы')}
                            </ContextMenuItem>
                            {canFillForms && (
                              <>
                                <ContextMenuSeparator />
                                <ContextMenuItem onSelect={() => void navigate({ to: '/projects/$code/forms', params: { code }, search: {} })}>
                                  <ClipboardPen />
                                  {tr('Заполнить форму')}
                                </ContextMenuItem>
                              </>
                            )}
                          </ContextMenuSubContent>
                        </ContextMenuSub>
                      </>
                    )}
                    {order.length > 0 && (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuItem onSelect={selectAll}>
                          <CheckCheck />
                          {tr('Выделить всё')}
                          <ContextMenuShortcut>Ctrl+A</ContextMenuShortcut>
                        </ContextMenuItem>
                      </>
                    )}
                  </>
                )}
              </ContextMenuContent>
            </ContextMenu>
          </div>

          {wide && prefs.pane && (
            <DetailsPane
              code={code}
              selected={pickedItems}
              current={{ name: placeName, items: items.length, docs: visibleDocs.length }}
              disciplines={disciplines}
              canThumbs={canThumbs}
              onClose={() => prefs.setPane(false)}
            />
          )}
        </div>

        {/* строка состояния */}
        <div className="flex h-7 shrink-0 items-center gap-3 border-t px-3 text-xs text-muted-foreground">
          <span>{tr('Элементов: {{n}}', { n: items.length })}</span>
          {picked.size > 0 && (
            <span>
              {tr('Выбрано: {{n}}', { n: picked.size })}
              {pickedSize > 0 && ` · ${formatSize(pickedSize)}`}
            </span>
          )}
          {cut.size > 0 && (
            <span className="text-foreground/80">
              {tr('Вырезано: {{n}}', { n: cut.size })} —{' '}
              <button type="button" className="underline underline-offset-2" onClick={() => setCut(new Set())}>
                {tr('отменить')}
              </button>
            </span>
          )}
          <div className="ml-auto flex items-center gap-0.5">
            <button type="button" title={tr('Таблица')} aria-label={tr('Таблица')} aria-pressed={prefs.view === 'details'} onClick={() => prefs.setView('details')} className={cn('grid size-6 place-items-center rounded-sm hover:bg-muted', prefs.view === 'details' && 'bg-sky-500/20 text-foreground')}>
              <DetailsIcon className="size-3.5" />
            </button>
            <button type="button" title={tr('Крупные значки')} aria-label={tr('Крупные значки')} aria-pressed={prefs.view === 'large'} onClick={() => prefs.setView('large')} className={cn('grid size-6 place-items-center rounded-sm hover:bg-muted', prefs.view === 'large' && 'bg-sky-500/20 text-foreground')}>
              <LargeIcon className="size-3.5" />
            </button>
          </div>
        </div>
      </div>

      {moveOpen && (
        <FolderPickerDialog
          title={pickedFolders.length > 0 ? tr('Переместить выбранное: {{size}}', { size: picked.size }) : tr('Переместить документов: {{size}}', { size: picked.size })}
          description={tr('Выберите папку. Документы, которые вы менять не вправе, останутся на месте.')}
          folders={folders}
          disabled={pickedFolders.flatMap(subtreeIds)}
          busy={move.isPending}
          onClose={() => setMoveOpen(false)}
          onPick={(folder) => moveTo(keysToPayload(picked), folder)}
        />
      )}
      {deleteOpen && (
        <DeleteItemsDialog
          docs={deletableDocs.length}
          folders={deletableFolders.length}
          skipped={picked.size - deletableDocs.length - deletableFolders.length}
          busy={remove.isPending}
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => remove.mutate()}
        />
      )}
      <FolderDialogs
        projectId={p.id}
        folders={folders}
        dlg={folderDlg}
        onClose={() => setFolderDlg(null)}
        onCreated={(id) => selectOnly(folderKey(id))}
        onDeleted={(node) => realFolderId === node.id && go(node.parent_id ?? 'all')}
      />
      {uploading && (
        <UploadDocumentDialog
          projectId={p.id}
          presetFolderId={uploadFolder ?? here}
          onClose={() => {
            setUploading(false)
            setUploadFolder(null)
          }}
        />
      )}
      {folderUpload && <BulkUploadDialog projectId={p.id} baseFolderId={here} onClose={() => setFolderUpload(false)} />}
      {dropped && <BulkUploadDialog projectId={p.id} baseFolderId={dropped.folder} initial={dropped.files} onClose={() => setDropped(null)} />}
    </div>
  )
}

function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border bg-card py-0.5 pl-2 pr-0.5">
      {label}
      <button type="button" aria-label={tr('Убрать фильтр')} className="grid size-4 place-items-center rounded-full hover:bg-muted" onClick={onClear}>
        <X className="size-3" />
      </button>
    </span>
  )
}
