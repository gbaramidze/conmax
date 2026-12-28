import { useQuery } from '@tanstack/react-query'
import { Building2, FolderOpen, Loader2, Plus, Trash2, Upload, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SearchSelect } from '@/components/search-select'
import { Button } from '@/components/ui/button'
import { DatePicker } from '@/components/ui/date-picker'
import { MAX_FILE_BYTES } from '@/features/activity/api'
import { useAuth } from '@/features/auth/auth-provider'
import { ProjectFilePicker } from '@/features/boards/project-file-picker'
import { orgOverviewQuery } from '@/features/contractors/api'
import { CbsPicker } from '@/features/budget/cbs-picker'
import { budgetItemText } from '@/features/forms/answers'
import { disciplinesQuery, flattenDisciplines } from '@/features/disciplines/api'
import { FileKindBadge } from '@/features/documents/file-kind'
import { roomSpecsQuery, roomTypesQuery } from '@/features/ffe/api'
import { floorDutiesQuery, formBudgetQuery, formSuggestQuery, pickedToFiles, uploadFormFile, type FormFile } from '@/features/forms/api'
import { leaveField, type LeaveValue } from '@/features/forms/leave'
import { LeaveInput } from '@/features/forms/leave-view'
import { alwaysRequired, PLACE_MODES, PRIORITIES, PRIORITY_LABELS, type Answers, type FormField, type FormSchema, type PlaceValue, type RecipientsValue } from '@/features/forms/schema'
import { flattenTree, locationsQuery, type LocationRow } from '@/features/locations/api'
import { LocationTreeSelect } from '@/features/locations/location-tree-select'
import { projectMembersQuery, projectRolesQuery } from '@/features/projects/api'
import { memberOptions } from '@/features/projects/member-options'
import { tr, trData } from '@/lib/tr'
import { cn } from '@/lib/utils'

export const inputClass = 'w-full rounded-md border bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 md:text-sm'

/** Переключатель из нескольких вариантов в ряд; на телефоне переносится. */
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T | null; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'min-h-11 rounded-md border px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9',
            value === o.value ? 'border-foreground bg-foreground font-medium text-background' : 'bg-background hover:bg-muted',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Короткая подпись этажа на кнопке: номер из кода (F07 → 7, B1 → B1), иначе название. */
const floorShort = (l: LocationRow) => {
  const m = /^F0*(\d+)$/.exec(l.code)
  return m ? m[1] : l.code
}

/** Этажи кнопками, по корпусам. Нажатие с Shift отмечает все этажи между прошлым и этим. */
export function FloorPicker({ projectId, value, onChange }: { projectId: string; value: string[]; onChange: (ids: string[]) => void }) {
  const { data: rows = [], isLoading } = useQuery(locationsQuery(projectId))
  const last = useRef<string | null>(null)
  const groups = useMemo(() => {
    const nodes = flattenTree(rows)
    const byPath = new Map(nodes.map((n) => [n.path, n]))
    const out = new Map<string, { title: string; floors: LocationRow[] }>()
    for (const n of nodes) {
      if (n.kind !== 'floor' && n.kind !== 'zone') continue
      if (n.kind === 'zone' && n.path.split('.').some((_, i, a) => i < a.length - 1 && byPath.get(a.slice(0, i + 1).join('.'))?.kind === 'floor')) continue
      const parent = n.path.split('.').slice(0, -1)
      const key = parent.join('.')
      if (!out.has(key)) out.set(key, { title: parent.map((_, i) => trData(byPath.get(parent.slice(0, i + 1).join('.'))?.name)).join(' › '), floors: [] })
      out.get(key)!.floors.push(n)
    }
    return [...out.entries()]
  }, [rows])
  const picked = new Set(value)
  const click = (list: LocationRow[], id: string, shift: boolean) => {
    const next = new Set(picked)
    const from = list.findIndex((f) => f.id === last.current)
    const to = list.findIndex((f) => f.id === id)
    if (shift && from >= 0) for (const f of list.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(f.id)
    else if (next.has(id)) next.delete(id)
    else next.add(id)
    last.current = id
    onChange([...next])
  }
  if (isLoading) return <p className="text-sm text-muted-foreground">{tr('Загружаем этажи…')}</p>
  if (groups.length === 0) return <p className="text-sm text-muted-foreground">{tr('В структуре проекта ещё нет этажей.')}</p>
  return (
    <div className="flex flex-col gap-3">
      {groups.map(([key, g]) => {
        const all = g.floors.every((f) => picked.has(f.id))
        return (
          <div key={key} role="group" aria-label={g.title} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>{g.title}</span>
              <button
                type="button"
                className="min-h-8 rounded px-1 underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  const ids = new Set(g.floors.map((f) => f.id))
                  onChange(all ? value.filter((x) => !ids.has(x)) : [...new Set([...value, ...ids])])
                }}
              >
                {all ? tr('Снять все') : tr('Отметить все')}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {g.floors.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={picked.has(f.id)}
                  title={trData(f.name)}
                  aria-label={trData(f.name)}
                  onClick={(e) => click(g.floors, f.id, e.shiftKey)}
                  className={cn(
                    'h-11 min-w-11 select-none rounded-md border px-2 text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:min-w-9',
                    picked.has(f.id) ? 'border-foreground bg-foreground font-medium text-background' : 'bg-background hover:bg-muted',
                  )}
                >
                  {floorShort(f)}
                </button>
              ))}
            </div>
          </div>
        )
      })}
      <p className="hidden text-xs text-muted-foreground sm:block">{tr('Чтобы отметить этажи подряд, нажмите первый, затем последний с клавишей Shift.')}</p>
    </div>
  )
}

function PlaceInput({ projectId, value, onChange }: { projectId: string; value: PlaceValue | undefined; onChange: (v: PlaceValue) => void }) {
  const { data: types } = useQuery({ ...roomTypesQuery(projectId), enabled: value?.mode === 'room_type' })
  return (
    <div className="flex flex-col gap-3">
      <Segmented label={tr('Место')} value={value?.mode ?? null} options={PLACE_MODES} onChange={(mode) => mode !== value?.mode && onChange({ mode })} />
      {value?.mode === 'floors' && <FloorPicker projectId={projectId} value={value.ids ?? []} onChange={(ids) => onChange({ mode: 'floors', ids })} />}
      {value?.mode === 'rooms' && (
        <LocationTreeSelect projectId={projectId} multiple values={value.ids ?? []} onValuesChange={(ids) => onChange({ mode: 'rooms', ids })} noneLabel={tr('Выберите помещения')} />
      )}
      {value?.mode === 'room_type' &&
        (types && types.types.length === 0 ? (
          <p className="text-sm text-muted-foreground">{tr('В проекте ещё нет типов номеров.')}</p>
        ) : (
          <SearchSelect ariaLabel={tr('Тип номера')} value={value.room_type_id ?? ''} onChange={(id) => onChange({ mode: 'room_type', room_type_id: id, room_type_name: types?.types.find((t) => t.id === id)?.name })} options={(types?.types ?? []).map((t) => ({ value: t.id, label: t.name }))} />
        ))}
      {value?.mode === 'area' && (
        <input aria-label={tr('Зона или система')} className={cn(inputClass, 'h-11 sm:h-10')} maxLength={300} value={value.text ?? ''} placeholder={tr('Например, лестница 2 или система дымоудаления')} onChange={(e) => onChange({ mode: 'area', text: e.target.value })} />
      )}
    </div>
  )
}

/** Места формы, по которым система подбирает подрядчиков. */
export function usePlaceIds(projectId: string, place: PlaceValue | undefined) {
  const { data: specs } = useQuery({ ...roomSpecsQuery(projectId), enabled: place?.mode === 'room_type' })
  if (place?.mode === 'room_type') return (specs ?? []).filter((s) => s.type_id === place.room_type_id && !!place.room_type_id).map((s) => s.location_id)
  return place?.mode === 'floors' || place?.mode === 'rooms' ? (place.ids ?? []) : []
}

function RecipientsInput({
  projectId,
  schema,
  data,
  value,
  onChange,
}: {
  projectId: string
  schema: FormSchema
  data: Answers
  value: RecipientsValue | undefined
  onChange: (v: RecipientsValue) => void
}) {
  const v: RecipientsValue = { orgs: value?.orgs ?? [], users: value?.users ?? [] }
  const { data: members = [] } = useQuery(projectMembersQuery(projectId))
  const { data: roles = [] } = useQuery(projectRolesQuery)
  const { data: orgs = [] } = useQuery(orgOverviewQuery(projectId))
  const { data: duties = [] } = useQuery(floorDutiesQuery(projectId))
  const place = data[schema.fields.find((f) => f.type === 'location')?.id ?? ''] as PlaceValue | undefined
  const discipline = (data[schema.fields.find((f) => f.type === 'discipline')?.id ?? ''] as string | undefined) || null
  const ids = usePlaceIds(projectId, place)
  const { data: suggest } = useQuery({ ...formSuggestQuery(projectId, place?.mode === 'project', ids, discipline), enabled: !!place, placeholderData: (p) => p })

  // подрядчики: участники проекта и те, кто записан за этажами
  const names = new Map<string, string>()
  for (const o of orgs) if (o.kind !== 'own') names.set(o.organization_id, o.name)
  for (const d of duties) if (d.organization_id && d.organization) names.set(d.organization_id, d.organization.name)
  const people = new Map<string, number>()
  for (const o of orgs) people.set(o.organization_id, o.members)
  const suggested = new Set(suggest?.orgs ?? [])
  const missing = [...suggested].filter((o) => !v.orgs.includes(o))
  const toggle = (id: string) => onChange({ ...v, orgs: v.orgs.includes(id) ? v.orgs.filter((x) => x !== id) : [...v.orgs, id] })
  const sorted = [...names.entries()].sort((a, b) => Number(suggested.has(b[0])) - Number(suggested.has(a[0])) || a[1].localeCompare(b[1]))

  const roleRows = schema.recipients.roles.map((id) => ({ id, name: roles.find((r) => r.id === id)?.name, people: members.filter((m) => m.role?.id === id && m.user).map((m) => m.user!.full_name) }))
  const emptyRoles = roleRows.filter((r) => r.name && r.people.length === 0)
  const dutyPeople = members.filter((m, i) => m.user && suggest?.users.includes(m.user.id) && members.findIndex((x) => x.user?.id === m.user!.id) === i)
  const options = memberOptions(members)

  return (
    <div className="flex flex-col gap-4">
      {(roleRows.length > 0 || dutyPeople.length > 0) && (
        <div className="flex flex-col gap-1.5">
          <h4 className="text-sm font-medium">{tr('Получат всегда')}</h4>
          <ul className="flex flex-col gap-1 text-sm">
            {roleRows
              .filter((r) => r.name && r.people.length > 0)
              .map((r) => (
                <li key={r.id}>
                  {trData(r.name)}: <span className="text-muted-foreground">{r.people.join(', ')}</span>
                </li>
              ))}
            {dutyPeople.map((m) => (
              <li key={m.user!.id}>
                {tr('Отвечает за выбранное место')}: <span className="text-muted-foreground">{m.user!.full_name}</span>
              </li>
            ))}
          </ul>
          {emptyRoles.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{tr('В проекте никого нет на этих должностях: {{list}}', { list: emptyRoles.map((r) => trData(r.name)).join(', ') })}</p>}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-sm font-medium">{tr('Подрядчики')}</h4>
          {missing.length > 0 && (
            <Button type="button" size="sm" variant="outline" onClick={() => onChange({ ...v, orgs: [...v.orgs, ...missing] })}>
              <Plus /> {tr('Добавить подходящих: {{n}}', { n: missing.length })}
            </Button>
          )}
        </div>
        {sorted.length === 0 ? (
          <p className="text-sm text-muted-foreground">{tr('В проекте пока нет подрядчиков.')}</p>
        ) : (
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {sorted.map(([id, name]) => (
              <li key={id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border px-3 py-1.5 text-sm has-checked:border-foreground hover:bg-muted/50">
                  <input type="checkbox" className="size-4 shrink-0 accent-foreground" checked={v.orgs.includes(id)} onChange={() => toggle(id)} />
                  <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block">{name}</span>
                    {!people.get(id) && <span className="block text-xs text-amber-700 dark:text-amber-300">{tr('нет людей в проекте — уведомление не придёт')}</span>}
                  </span>
                  {suggested.has(id) && <span className="shrink-0 rounded-full bg-signal px-2 py-0.5 text-xs text-signal-foreground">{tr('по месту')}</span>}
                </label>
              </li>
            ))}
          </ul>
        )}
        {place && suggest && suggested.size === 0 && sorted.length > 0 && (
          <p className="text-xs text-muted-foreground">{tr('За это место ни один подрядчик не записан, выберите сами. Этажи назначаются в настройке форм.')}</p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <h4 className="text-sm font-medium">{tr('Ещё люди')}</h4>
        {v.users.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {v.users.map((id) => {
              const name = options.find((o) => o.value === id)?.label ?? '—'
              return (
                <li key={id} className="flex items-center gap-1 rounded-full border bg-muted/50 pl-3 text-sm">
                  {name}
                  <button type="button" aria-label={tr('Убрать: {{name}}', { name })} onClick={() => onChange({ ...v, users: v.users.filter((x) => x !== id) })} className="grid size-9 place-items-center rounded-full outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:size-7">
                    <X className="size-3.5" />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        <SearchSelect ariaLabel={tr('Добавить человека')} placeholder={tr('Добавить человека')} value="" onChange={(id) => id && onChange({ ...v, users: [...v.users, id] })} options={options.filter((o) => !v.users.includes(o.value))} />
      </div>
    </div>
  )
}

function AttachmentsInput({ projectId, files, onChange }: { projectId: string; files: FormFile[]; onChange: (update: (prev: FormFile[]) => FormFile[]) => void }) {
  const { tenantId } = useAuth()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(0)
  const [catalog, setCatalog] = useState(false)
  const add = (list: FormFile[]) => onChange((prev) => [...prev, ...list.filter((x) => !prev.some((p) => p.file_id === x.file_id))])
  const upload = async (list: File[]) => {
    for (const f of list) {
      if (f.size > MAX_FILE_BYTES) {
        toast.error(tr('Файл «{{name}}» больше 150 МБ.', { name: f.name }))
        continue
      }
      setBusy((n) => n + 1)
      try {
        add([await uploadFormFile(projectId, tenantId!, f)])
      } catch {
        toast.error(tr('Не удалось загрузить «{{name}}». Попробуйте ещё раз.', { name: f.name }))
      } finally {
        setBusy((n) => n - 1)
      }
    }
  }
  return (
    <div
      className="flex flex-col gap-2"
      onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        void upload([...e.dataTransfer.files])
      }}
    >
      {files.length > 0 && (
        <ul className="flex flex-col divide-y rounded-md border">
          {files.map((f) => (
            <li key={f.file_id} className="flex items-center gap-2.5 px-3 py-1 text-sm">
              <FileKindBadge name={f.name} />
              <span className="min-w-0 flex-1">{f.name}</span>
              {f.document_id && <span className="shrink-0 text-xs text-muted-foreground">{tr('из документов')}</span>}
              <Button type="button" variant="ghost" size="icon" aria-label={tr('Убрать: {{name}}', { name: f.name })} onClick={() => onChange((prev) => prev.filter((x) => x.file_id !== f.file_id))}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void upload([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
        <Button type="button" variant="outline" onClick={() => input.current?.click()}>
          {busy > 0 ? <Loader2 className="animate-spin" /> : <Upload />} {busy > 0 ? tr('Загружаем: {{n}}', { n: busy }) : tr('Загрузить файлы')}
        </Button>
        <Button type="button" variant="outline" onClick={() => setCatalog(true)}>
          <FolderOpen /> {tr('Из файлов проекта')}
        </Button>
      </div>
      <ProjectFilePicker
        projectId={projectId}
        open={catalog}
        onOpenChange={setCatalog}
        taken={new Set(files.map((f) => (f.document_id ? `doc:${f.document_id}` : `file:${f.file_id}`)))}
        onPick={async (items) => {
          const list = await pickedToFiles(items)
          add(list)
          if (list.length < items.length) toast.error(tr('У части документов нет действующей версии, они не добавлены.'))
        }}
      />
    </div>
  )
}

function TableInput({ field, value, onChange }: { field: FormField; value: string[][] | undefined; onChange: (v: string[][]) => void }) {
  const rows = value ?? []
  const cols = field.columns ?? []
  return (
    <div className="flex flex-col gap-2">
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full min-w-[28rem] text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                {cols.map((c) => (
                  <th key={c.id} className="px-2 py-1.5 font-medium">
                    {trData(c.label)}
                  </th>
                ))}
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-b last:border-0">
                  {cols.map((c, k) => (
                    <td key={c.id} className="p-1">
                      <input
                        aria-label={`${trData(c.label)}, ${i + 1}`}
                        maxLength={500}
                        value={r[k] ?? ''}
                        onChange={(e) => onChange(rows.map((x, n) => (n === i ? cols.map((_, j) => (j === k ? e.target.value : (x[j] ?? ''))) : x)))}
                        className="h-10 w-full rounded bg-transparent px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                    </td>
                  ))}
                  <td>
                    <Button type="button" variant="ghost" size="icon" aria-label={tr('Удалить строку {{n}}', { n: i + 1 })} onClick={() => onChange(rows.filter((_, n) => n !== i))}>
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Button type="button" variant="outline" size="sm" className="self-start" disabled={rows.length >= 200} onClick={() => onChange([...rows, cols.map(() => '')])}>
        <Plus /> {tr('Добавить строку')}
      </Button>
    </div>
  )
}

/** Позиции бюджета: к одной форме их может относиться несколько. */
function BudgetInput({ id, projectId, value, onChange }: { id: string; projectId: string; value: string[]; onChange: (v: string[]) => void }) {
  const { data: items } = useQuery(formBudgetQuery(projectId))
  const free = useMemo(() => (items ?? []).filter((i) => !i.deleted), [items])
  if (items && free.length === 0 && value.length === 0) return <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">{tr('В проекте пока нет статей бюджета.')}</p>
  return (
    <div className="flex flex-col gap-1.5">
      {items && value.length > 0 && (
        <ul className="divide-y rounded-md border">
          {value.map((x) => {
            const label = budgetItemText(x, items) || tr('Статья удалена из бюджета')
            return (
              <li key={x} className="flex items-center gap-2 py-1 pl-3 pr-1 text-sm">
                <span className="min-w-0 flex-1">{label}</span>
                <Button type="button" variant="ghost" size="icon" aria-label={tr('Убрать: {{name}}', { name: label })} onClick={() => onChange(value.filter((y) => y !== x))}>
                  <X />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <CbsPicker
        id={id}
        items={free}
        value=""
        disabled={!items || value.length >= 20}
        placeholder={value.length ? tr('Добавить ещё позицию') : tr('Выберите позицию')}
        onChange={(x) => {
          if (!value.includes(x)) onChange([...value, x])
        }}
        className="min-h-11 sm:min-h-10"
      />
      <p className="text-xs text-muted-foreground">{tr('Видят только сотрудники компании: подрядчику и в PDF позиция не показывается.')}</p>
    </div>
  )
}

/** Поля формы для заполнения. Тот же компонент показывает просмотр в конструкторе. */
export function FormFields({
  projectId,
  schema,
  data,
  onChange,
  files,
  onFiles,
  invalid,
  preview,
}: {
  projectId: string
  schema: FormSchema
  data: Answers
  onChange: (id: string, v: unknown) => void
  files: FormFile[]
  onFiles: (update: (prev: FormFile[]) => FormFile[]) => void
  /** id незаполненных обязательных полей */
  invalid?: Set<string>
  /** Просмотр в конструкторе: файлы не загружаем */
  preview?: boolean
}) {
  const { data: members = [] } = useQuery({ ...projectMembersQuery(projectId), enabled: schema.fields.some((f) => f.type === 'person') })
  const { data: disciplines = [] } = useQuery({ ...disciplinesQuery(projectId), enabled: schema.fields.some((f) => f.type === 'discipline') })

  const control = (f: FormField) => {
    const v = data[f.id]
    const set = (x: unknown) => onChange(f.id, x)
    const label = trData(f.label)
    const bad = invalid?.has(f.id)
    switch (f.type) {
      case 'subject':
      case 'text':
        return <input id={f.id} aria-invalid={bad} maxLength={f.type === 'subject' ? 200 : 500} value={(v as string) ?? ''} onChange={(e) => set(e.target.value)} className={cn(inputClass, 'h-11 sm:h-10')} />
      case 'textarea':
        return <textarea id={f.id} aria-invalid={bad} rows={5} maxLength={10000} value={(v as string) ?? ''} onChange={(e) => set(e.target.value)} className={cn(inputClass, 'py-2')} />
      case 'number':
        return <input id={f.id} aria-invalid={bad} type="number" step="any" inputMode="decimal" value={(v as string) ?? ''} onChange={(e) => set(e.target.value)} className={cn(inputClass, 'h-11 tabular-nums sm:h-10')} />
      case 'date':
      case 'due':
        return <DatePicker id={f.id} aria-label={label} value={(v as string) ?? ''} onChange={set} />
      case 'select':
        return <SearchSelect id={f.id} ariaLabel={label} value={(v as string) ?? ''} onChange={set} noneLabel={f.required ? undefined : tr('Не выбрано')} options={(f.options ?? []).map((o) => ({ value: o.id, label: trData(o.label) }))} />
      case 'multiselect': {
        const list = (v as string[]) ?? []
        return (
          <div className="flex flex-col gap-1">
            {(f.options ?? []).map((o) => (
              <label key={o.id} className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm sm:min-h-8">
                <input type="checkbox" className="size-4 accent-foreground" checked={list.includes(o.id)} onChange={() => set(list.includes(o.id) ? list.filter((x) => x !== o.id) : [...list, o.id])} />
                {trData(o.label)}
              </label>
            ))}
          </div>
        )
      }
      case 'checkbox':
        return (
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
            <input id={f.id} type="checkbox" className="size-4 accent-foreground" checked={v === true} onChange={(e) => set(e.target.checked)} />
            {label}
            {f.required && <span className="text-destructive">*</span>}
          </label>
        )
      case 'table':
        return <TableInput field={f} value={v as string[][] | undefined} onChange={set} />
      case 'person':
        return <SearchSelect id={f.id} ariaLabel={label} value={(v as string) ?? ''} onChange={set} noneLabel={f.required ? undefined : tr('Не выбран')} options={memberOptions(members)} />
      case 'discipline':
        return (
          <SearchSelect
            id={f.id}
            ariaLabel={label}
            value={(v as string) ?? ''}
            onChange={set}
            noneLabel={f.required ? undefined : tr('Не указан')}
            options={flattenDisciplines(disciplines).map((d) => ({ value: d.id, label: `${'– '.repeat(d.depth)}${trData(d.name)}`, hint: d.code }))}
          />
        )
      case 'budget':
        return <BudgetInput id={f.id} projectId={projectId} value={(v as string[]) ?? []} onChange={set} />
      case 'leave':
        return <LeaveInput id={f.id} projectId={projectId} limits={f.limits} value={(v as LeaveValue) ?? {}} onChange={set} invalid={bad} />
      case 'location':
        return <PlaceInput projectId={projectId} value={v as PlaceValue | undefined} onChange={set} />
      case 'priority':
        return <Segmented label={label} value={(v as (typeof PRIORITIES)[number]) ?? null} onChange={set} options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABELS[p] }))} />
      case 'attachments':
        if (preview) return <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">{tr('Здесь будут кнопки «Загрузить файлы» и «Из файлов проекта».')}</p>
        return <AttachmentsInput projectId={projectId} files={files} onChange={onFiles} />
      case 'recipients':
        return <RecipientsInput projectId={projectId} schema={schema} data={data} value={v as RecipientsValue | undefined} onChange={set} />
      default:
        return null
    }
  }

  // тему заявления на отпуск человек не пишет: она собирается из дат
  const fields = leaveField(schema) ? schema.fields.filter((f) => f.type !== 'subject') : schema.fields
  return (
    <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
      {fields.map((f) =>
        f.type === 'section' ? (
          <div key={f.id} className="border-t pt-4 first:border-0 first:pt-0 sm:col-span-2">
            <h3 className="text-base font-semibold">{trData(f.label)}</h3>
            {f.help && <p className="text-sm text-muted-foreground">{trData(f.help)}</p>}
          </div>
        ) : (
          <div key={f.id} id={`field-${f.id}`} className={cn('flex min-w-0 scroll-mt-24 flex-col gap-1.5', !f.half && 'sm:col-span-2')}>
            {f.type !== 'checkbox' && (
              <label htmlFor={f.id} className="text-sm font-medium">
                {trData(f.label)}
                {(f.required || alwaysRequired(f)) && (
                  <span className="text-destructive" title={tr('Обязательное поле')}>
                    {' '}
                    *
                  </span>
                )}
              </label>
            )}
            {control(f)}
            {f.help && <p className="text-xs text-muted-foreground">{trData(f.help)}</p>}
            {invalid?.has(f.id) && f.type !== 'leave' && <p className="text-xs font-medium text-destructive">{tr('Заполните это поле')}</p>}
          </div>
        ),
      )}
    </div>
  )
}
