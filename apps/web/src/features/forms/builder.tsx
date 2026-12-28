import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useBlocker } from '@tanstack/react-router'
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, GripVertical, ImagePlus, Loader2, Plus, Trash2, X } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { formError, saveTemplate, type FormFile, type FormTemplate } from '@/features/forms/api'
import { FormFields, inputClass, Segmented } from '@/features/forms/fields'
import { DEFAULT_LIMITS, leaveField } from '@/features/forms/leave'
import { LEAVE_KINDS } from '@/features/forms/leave-view'
import { readLogo } from '@/features/forms/logo'
import { alwaysRequired, blockDef, BLOCKS, newField, newId, type Answers, type FieldOption, type FieldType, type FormField, type FormSchema } from '@/features/forms/schema'
import { projectMembersQuery, projectRolesQuery } from '@/features/projects/api'
import { tr, trData } from '@/lib/tr'
import { cn } from '@/lib/utils'

export interface TemplateDraft {
  id: string | null
  name: string
  description: string
  prefix: string
  schema: FormSchema
  status: FormTemplate['status']
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-soft">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm sm:min-h-8">
      <input type="checkbox" className="size-4 shrink-0 accent-foreground" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0">{children}</span>
    </label>
  )
}

/** Роли проекта галочками; рядом видно, кто сейчас в этой роли. */
function RolePicker({ projectId, value, onChange }: { projectId: string; value: string[]; onChange: (ids: string[]) => void }) {
  const { data: roles = [] } = useQuery(projectRolesQuery)
  const { data: members = [] } = useQuery(projectMembersQuery(projectId))
  const people = (id: string) => [...new Set(members.filter((m) => m.role?.id === id && m.user).map((m) => m.user!.full_name))]
  // сначала роли, в которых есть люди: остальные в этом проекте никому не придут
  const sorted = [...roles].sort((a, b) => Number(people(b.id).length > 0) - Number(people(a.id).length > 0))
  return (
    <div className="max-h-72 overflow-y-auto rounded-md border px-3 py-1">
      {sorted.map((r) => {
        const list = people(r.id)
        return (
          <Check key={r.id} checked={value.includes(r.id)} onChange={(on) => onChange(on ? [...value, r.id] : value.filter((x) => x !== r.id))}>
            {trData(r.name)} <span className="text-xs text-muted-foreground">{list.length ? list.join(', ') : tr('в проекте никого нет')}</span>
          </Check>
        )
      })}
    </div>
  )
}

/** Варианты ответа или столбцы таблицы. */
function OptionList({ items, onChange, addLabel, itemLabel }: { items: FieldOption[]; onChange: (v: FieldOption[]) => void; addLabel: string; itemLabel: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((o, i) => (
        <div key={o.id} className="flex items-center gap-1">
          <input
            aria-label={`${itemLabel} ${i + 1}`}
            maxLength={200}
            value={trData(o.label)}
            onChange={(e) => onChange(items.map((x) => (x.id === o.id ? { ...x, label: e.target.value } : x)))}
            className={cn(inputClass, 'h-10 sm:h-9')}
          />
          <Button type="button" variant="ghost" size="icon" disabled={items.length < 2} aria-label={tr('Убрать: {{name}}', { name: trData(o.label) })} onClick={() => onChange(items.filter((x) => x.id !== o.id))}>
            <X />
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => onChange([...items, { id: newId(), label: '' }])}>
        <Plus /> {addLabel}
      </Button>
    </div>
  )
}

/** Настройки блока «Отпуск»: дни в году и логотип для PDF. */
function LeaveSettings({ field, onChange }: { field: FormField; onChange: (f: FormField) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const limits = field.limits ?? DEFAULT_LIMITS
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        {LEAVE_KINDS.map(({ kind, label }) => (
          <label key={kind} className="flex flex-col gap-1 text-sm">
            {tr('{{name}}, дней в году', { name: label })}
            <input inputMode="numeric" maxLength={3} value={limits[kind]} onChange={(e) => onChange({ ...field, limits: { ...limits, [kind]: Number(e.target.value.replace(/\D/g, '')) } })} className={cn(inputClass, 'h-10 tabular-nums')} />
          </label>
        ))}
      </div>
      <div className="flex flex-col gap-1.5 text-sm">
        {tr('Логотип в PDF (необязательно)')}
        {field.logo && <img src={field.logo} alt={tr('Логотип')} className="h-14 max-w-full self-start rounded border bg-white object-contain p-1" />}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) readLogo(file).then((logo) => onChange({ ...field, logo }), () => toast.error(tr('Не удалось прочитать картинку. Попробуйте PNG или JPG.')))
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
            <ImagePlus /> {field.logo ? tr('Заменить логотип') : tr('Добавить логотип')}
          </Button>
          {field.logo && (
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ ...field, logo: undefined })}>
              <X /> {tr('Убрать логотип')}
            </Button>
          )}
        </div>
      </div>
    </>
  )
}

function BlockRow({
  field,
  autoSubject,
  index,
  count,
  open,
  onOpen,
  onChange,
  onMove,
  onRemove,
}: {
  field: FormField
  /** В форме есть отпуск: тема собирается из дат сама */
  autoSubject: boolean
  index: number
  count: number
  open: boolean
  onOpen: () => void
  onChange: (f: FormField) => void
  onMove: (to: number) => void
  onRemove: () => void
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: field.id })
  const def = blockDef(field.type)
  const Icon = def.icon
  const name = trData(field.label) || def.label
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={cn('rounded-md border bg-background', isDragging && 'relative z-10 shadow-lg', open && 'border-foreground/40')}>
      <div className="flex items-center gap-1 pr-1">
        <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners} aria-label={tr('Перетащить: {{name}}', { name })} className="grid h-11 w-8 shrink-0 cursor-grab touch-none place-items-center rounded text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <GripVertical className="size-4" />
        </button>
        <button type="button" onClick={onOpen} aria-expanded={open} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded py-1 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className={cn('min-w-0 flex-1', field.type === 'section' && 'font-semibold')}>
            {name}
            {(field.required || alwaysRequired(field)) && <span className="text-destructive"> *</span>}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">{def.label !== name && def.label}</span>
          <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
      </div>
      {open && (
        <div className="flex flex-col gap-3 border-t p-3">
          {field.type === 'subject' && autoSubject && <p className="text-sm text-muted-foreground">{tr('Тема собирается из дат отпуска, заполнять её не нужно.')}</p>}
          <label className="flex flex-col gap-1 text-sm">
            {tr('Название')}
            <input maxLength={200} value={trData(field.label)} onChange={(e) => onChange({ ...field, label: e.target.value })} className={cn(inputClass, 'h-10')} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            {tr('Подсказка под полем (необязательно)')}
            <input maxLength={500} value={trData(field.help)} onChange={(e) => onChange({ ...field, help: e.target.value })} className={cn(inputClass, 'h-10')} />
          </label>
          {(field.type === 'select' || field.type === 'multiselect') && (
            <div className="flex flex-col gap-1 text-sm">
              {tr('Варианты ответа')}
              <OptionList items={field.options ?? []} onChange={(options) => onChange({ ...field, options })} addLabel={tr('Добавить вариант')} itemLabel={tr('Вариант')} />
            </div>
          )}
          {field.type === 'table' && (
            <div className="flex flex-col gap-1 text-sm">
              {tr('Столбцы')}
              <OptionList items={field.columns ?? []} onChange={(columns) => onChange({ ...field, columns })} addLabel={tr('Добавить столбец')} itemLabel={tr('Столбец')} />
            </div>
          )}
          {field.type === 'leave' && <LeaveSettings field={field} onChange={onChange} />}
          <div className="flex flex-wrap items-center gap-x-5">
            {field.type !== 'section' && !alwaysRequired(field) && (
              <Check checked={!!field.required} onChange={(required) => onChange({ ...field, required })}>
                {tr('Обязательное')}
              </Check>
            )}
            {field.type !== 'section' && field.type !== 'leave' && (
              <Check checked={!!field.half} onChange={(half) => onChange({ ...field, half })}>
                {tr('В половину ширины')}
              </Check>
            )}
            <span className="ml-auto flex">
              <Button type="button" variant="ghost" size="icon" disabled={index === 0} aria-label={tr('Выше')} title={tr('Выше')} onClick={() => onMove(index - 1)}>
                <ArrowUp />
              </Button>
              <Button type="button" variant="ghost" size="icon" disabled={index === count - 1} aria-label={tr('Ниже')} title={tr('Ниже')} onClick={() => onMove(index + 1)}>
                <ArrowDown />
              </Button>
              {field.type !== 'subject' && (
                <Button type="button" variant="ghost" size="icon" aria-label={tr('Убрать блок')} title={tr('Убрать блок')} onClick={onRemove}>
                  <Trash2 />
                </Button>
              )}
            </span>
          </div>
        </div>
      )}
    </li>
  )
}

/** Конструктор формы: слева блоки и правила, справа — та же форма, какой её увидит заполняющий. */
export function FormBuilder({ projectId, initial, onClose }: { projectId: string; initial: TemplateDraft; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [t, setT] = useState(initial)
  const [dirty, setDirty] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [view, setView] = useState<'edit' | 'preview'>('edit')
  const [answers, setAnswers] = useState<Answers>({})
  const [files, setFiles] = useState<FormFile[]>([])
  const { schema } = t
  const set = (patch: Partial<TemplateDraft>) => {
    setT((x) => ({ ...x, ...patch }))
    setDirty(true)
  }
  const setSchema = (patch: Partial<FormSchema>) => {
    setT((x) => ({ ...x, schema: { ...x.schema, ...patch } }))
    setDirty(true)
  }
  const setFields = (fields: FormField[]) => setSchema({ fields })
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const used = new Set(schema.fields.map((f) => f.type))
  const add = (type: FieldType) => {
    const f = newField(type)
    setFields([...schema.fields, f])
    setOpenId(f.id)
  }
  const selects = schema.fields.filter((f) => f.type === 'select' || f.type === 'multiselect')
  const approvalField = selects.find((f) => f.id === schema.approval.field)

  const blocker = useBlocker({ shouldBlockFn: () => dirty, withResolver: true, enableBeforeUnload: () => dirty })
  const save = useMutation({
    mutationFn: (status: FormTemplate['status']) => {
      // правило согласования без своего поля не сработает: выключаем его явно
      const approval = schema.approval.mode === 'when' && !approvalField ? { ...schema.approval, mode: 'none' as const, field: undefined, options: [] } : schema.approval
      return saveTemplate(projectId, { ...t, status, schema: { ...schema, approval } })
    },
    onSuccess: async (_, status) => {
      setDirty(false)
      await queryClient.invalidateQueries({ queryKey: ['forms', projectId] })
      toast.success(status === 'active' ? tr('Форма сохранена, её можно заполнять') : tr('Черновик формы сохранён'))
      setTimeout(onClose)
    },
    onError: (e) => toast.error(formError(e)),
  })
  const trySave = (status: FormTemplate['status']) => {
    if (!t.name.trim()) return toast.error(tr('Назовите форму.'))
    if (!/^[A-Z][A-Z0-9]{0,7}$/.test(t.prefix)) return toast.error(tr('Приставка номера — от 1 до 8 заглавных латинских букв и цифр, первая — буква.'))
    const bad = schema.fields.find((f) => !f.label.trim() || [...(f.options ?? []), ...(f.columns ?? [])].some((o) => !o.label.trim()))
    if (bad) {
      setOpenId(bad.id)
      setView('edit')
      return toast.error(tr('Есть блок или вариант без названия.'))
    }
    if (schema.approval.mode === 'when' && approvalField && !schema.approval.options?.length) return toast.error(tr('Отметьте, при каких ответах нужно согласование.'))
    save.mutate(status)
  }

  const addMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="self-start">
          <Plus /> {tr('Добавить блок')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[60vh] w-80 overflow-y-auto">
        {[true, false].map((smart) => (
          <div key={String(smart)}>
            {!smart && <DropdownMenuSeparator />}
            <DropdownMenuLabel>{smart ? tr('Готовые блоки') : tr('Простые поля')}</DropdownMenuLabel>
            {BLOCKS.filter((b) => !!b.smart === smart && !(b.smart && used.has(b.type))).map((b) => (
              <DropdownMenuItem key={b.type} onSelect={() => add(b.type)}>
                <b.icon />
                <span className="flex min-w-0 flex-col">
                  <span>{b.label}</span>
                  <span className="text-xs text-muted-foreground">{b.hint}</span>
                </span>
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <div className="flex flex-col gap-4">
      <button type="button" onClick={onClose} className="inline-flex min-h-9 items-center gap-1.5 self-start rounded text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <ArrowLeft className="size-4" /> {tr('Настройка форм')}
      </button>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t.id ? trData(initial.name) : tr('Новая форма')}</h1>
        <div className="lg:hidden">
          <Segmented label={tr('Вид')} value={view} onChange={setView} options={[{ value: 'edit', label: tr('Настройка') }, { value: 'preview', label: tr('Просмотр') }]} />
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className={cn('flex min-w-0 flex-col gap-4', view === 'preview' && 'max-lg:hidden')}>
          <Section title={tr('Название и номер')}>
            <label className="flex flex-col gap-1 text-sm">
              {tr('Название формы')}
              <input maxLength={120} value={trData(t.name)} onChange={(e) => set({ name: e.target.value })} className={cn(inputClass, 'h-10')} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {tr('Для чего она (необязательно)')}
              <input maxLength={500} value={trData(t.description)} onChange={(e) => set({ description: e.target.value })} className={cn(inputClass, 'h-10')} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {tr('Приставка номера')}
              <span className="flex items-center gap-3">
                <input maxLength={8} value={t.prefix} onChange={(e) => set({ prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} className={cn(inputClass, 'h-10 w-32 font-mono')} />
                <span className="text-muted-foreground">{t.prefix && tr('номера будут {{a}}, {{b}}…', { a: `${t.prefix}-001`, b: `${t.prefix}-002` })}</span>
              </span>
            </label>
          </Section>

          <Section title={tr('Блоки формы')} hint={tr('Нажмите на блок, чтобы настроить его. Порядок меняется перетаскиванием за точки слева.')}>
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={({ active, over }) => {
                if (!over || active.id === over.id) return
                const at = (id: unknown) => schema.fields.findIndex((f) => f.id === id)
                setFields(arrayMove(schema.fields, at(active.id), at(over.id)))
              }}
            >
              <SortableContext items={schema.fields.map((f) => f.id)} strategy={verticalListSortingStrategy}>
                <ul className="flex flex-col gap-1.5">
                  {schema.fields.map((f, i) => (
                    <BlockRow
                      key={f.id}
                      field={f}
                      autoSubject={!!leaveField(schema)}
                      index={i}
                      count={schema.fields.length}
                      open={openId === f.id}
                      onOpen={() => setOpenId(openId === f.id ? null : f.id)}
                      onChange={(next) => setFields(schema.fields.map((x) => (x.id === f.id ? next : x)))}
                      onMove={(to) => setFields(arrayMove(schema.fields, i, to))}
                      onRemove={() => setFields(schema.fields.filter((x) => x.id !== f.id))}
                    />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
            {addMenu}
          </Section>

          <Section title={tr('Кто видит форму')}>
            <Segmented
              label={tr('Кто видит форму')}
              value={schema.private ? 'private' : 'all'}
              onChange={(v) => setSchema({ private: v === 'private' || undefined })}
              options={[
                { value: 'all', label: tr('Сотрудники проекта') },
                { value: 'private', label: tr('Закрытая') },
              ]}
            />
            <p className="text-sm text-muted-foreground">
              {schema.private
                ? tr('Видят только автор, согласующие и получатели. Для личных данных: отпуск, больничный, жалоба. Ответственным за этажи сама не уходит.')
                : tr('Видят все сотрудники, у которых есть право «Видеть формы проекта».')}
            </p>
          </Section>

          <Section title={tr('Кто получает всегда')} hint={tr('Этим ролям форма уходит сама. Подрядчиков и отдельных людей выбирает заполняющий в блоке «Получатели».')}>
            <RolePicker projectId={projectId} value={schema.recipients.roles} onChange={(roles) => setSchema({ recipients: { roles } })} />
          </Section>

          <Section title={tr('Согласование')} hint={tr('Пока форма не согласована, получатели её не видят.')}>
            <Segmented
              label={tr('Согласование')}
              value={schema.approval.mode}
              onChange={(mode) => setSchema({ approval: { ...schema.approval, mode, field: mode === 'when' ? (approvalField ?? selects[0])?.id : undefined, options: mode === 'when' ? schema.approval.options : [] } })}
              options={[
                { value: 'none', label: tr('Не нужно') },
                { value: 'always', label: tr('Всегда') },
                { value: 'when', label: tr('Смотря по ответу') },
              ]}
            />
            {schema.approval.mode === 'when' &&
              (selects.length === 0 ? (
                <p className="text-sm text-amber-700 dark:text-amber-300">{tr('Добавьте в форму блок «Один из списка» — согласование будет зависеть от ответа в нём.')}</p>
              ) : (
                <div className="flex flex-col gap-1">
                  {selects.length > 1 && (
                    <select aria-label={tr('Поле')} value={schema.approval.field ?? ''} onChange={(e) => setSchema({ approval: { ...schema.approval, field: e.target.value, options: [] } })} className="h-10 rounded-md border bg-background px-2 text-sm">
                      {selects.map((f) => (
                        <option key={f.id} value={f.id}>
                          {trData(f.label)}
                        </option>
                      ))}
                    </select>
                  )}
                  <p className="text-sm">{tr('Согласовывать, если в поле «{{name}}» выбрано:', { name: trData(approvalField?.label) })}</p>
                  {(approvalField?.options ?? []).map((o) => {
                    const list = schema.approval.options ?? []
                    return (
                      <Check key={o.id} checked={list.includes(o.id)} onChange={(on) => setSchema({ approval: { ...schema.approval, options: on ? [...list, o.id] : list.filter((x) => x !== o.id) } })}>
                        {trData(o.label)}
                      </Check>
                    )
                  })}
                </div>
              ))}
            {schema.approval.mode !== 'none' && (
              <div className="flex flex-col gap-1.5">
                <p className="text-sm">{tr('Кто согласует. Если никого не отметить — все, у кого есть право «Согласовывать и закрывать формы».')}</p>
                {schema.private && !schema.approval.roles?.length && <p className="text-sm text-amber-700 dark:text-amber-300">{tr('Форма закрытая: отметьте роли, иначе её увидят все, кто согласует формы.')}</p>}
                <RolePicker projectId={projectId} value={schema.approval.roles ?? []} onChange={(roles) => setSchema({ approval: { ...schema.approval, roles } })} />
              </div>
            )}
          </Section>

          <Section title={tr('Что дальше')}>
            <Segmented
              label={tr('Что дальше')}
              value={schema.flow}
              onChange={(flow) => setSchema({ flow })}
              options={[
                { value: 'execution', label: tr('Выполнить и закрыть') },
                { value: 'register', label: tr('Только записать и разослать') },
              ]}
            />
            <p className="text-sm text-muted-foreground">
              {schema.flow === 'execution' ? tr('Получатели отмечают выполнение, автор проверяет и закрывает форму.') : tr('Получатели отмечают, что ознакомились. Выполнять и закрывать ничего не нужно.')}
            </p>
          </Section>
        </div>

        <section className={cn('rounded-lg border border-dashed bg-card p-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto sm:p-5', view === 'edit' && 'max-lg:hidden')} aria-label={tr('Просмотр')}>
          <p className="mb-4 text-xs text-muted-foreground">{tr('Так форму увидит заполняющий. Здесь можно пробовать: ответы никуда не сохраняются.')}</p>
          <h2 className="mb-4 text-xl font-semibold">{trData(t.name) || tr('Без названия')}</h2>
          <FormFields projectId={projectId} schema={schema} data={answers} onChange={(id, v) => setAnswers((a) => ({ ...a, [id]: v }))} files={files} onFiles={setFiles} preview />
        </section>
      </div>

      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex flex-wrap items-center justify-end gap-2 rounded-lg border bg-card p-3 shadow-soft lg:bottom-4">
        {t.status !== 'active' && (
          <Button type="button" variant="outline" disabled={save.isPending} onClick={() => trySave('draft')}>
            {tr('Сохранить черновик')}
          </Button>
        )}
        <Button type="button" disabled={save.isPending} onClick={() => trySave('active')}>
          {save.isPending && <Loader2 className="animate-spin" />} {t.status === 'active' ? tr('Сохранить') : tr('Сохранить и включить')}
        </Button>
      </div>

      <Dialog open={blocker.status === 'blocked'} onOpenChange={(o) => !o && blocker.reset?.()}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{tr('Уйти без сохранения?')}</DialogTitle>
            <DialogDescription>{tr('Последние изменения в форме не сохранены.')}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => blocker.proceed?.()}>
              {tr('Уйти')}
            </Button>
            <Button onClick={() => blocker.reset?.()}>{tr('Остаться')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
