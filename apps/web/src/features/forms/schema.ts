import {
  AlignLeft,
  CalendarClock,
  CalendarDays,
  CheckSquare,
  CircleDot,
  Flag,
  Hash,
  Heading,
  ListChecks,
  MapPin,
  Network,
  Paperclip,
  Send,
  Table2,
  TextCursorInput,
  TreePalm,
  Type,
  User,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { DEFAULT_LIMITS, leaveField, leaveProblem, type LeaveLimits, type LeaveValue } from '@/features/forms/leave'
import { tr } from '@/lib/tr'

// Устройство формы: те же правила проверяет база (`private.form_schema_check`, миграции 184–188). Доки: 04-modules/32-forms.md

export type FieldType =
  | 'section'
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'select'
  | 'multiselect'
  | 'checkbox'
  | 'table'
  | 'person'
  | 'subject'
  | 'discipline'
  | 'location'
  | 'priority'
  | 'due'
  | 'attachments'
  | 'recipients'
  | 'budget'
  | 'leave'

export interface FieldOption {
  id: string
  label: string
}
export interface FormField {
  id: string
  type: FieldType
  label: string
  help?: string
  required?: boolean
  /** Половина ширины на компьютере: два поля в ряд */
  half?: boolean
  options?: FieldOption[]
  /** Столбцы таблицы */
  columns?: FieldOption[]
  /** Отпуск: дней в году */
  limits?: LeaveLimits
  /** Отпуск: логотип для PDF, картинка data:image/… */
  logo?: string
}
export interface FormSchema {
  /** execution — с исполнением и закрытием; register — записал и разослал */
  flow: 'execution' | 'register'
  fields: FormField[]
  approval: { mode: 'none' | 'always' | 'when'; field?: string; options?: string[]; roles?: string[] }
  /** Роли проекта, которые получают форму всегда */
  recipients: { roles: string[] }
  /** Закрытая: видят автор, согласующие и получатели, а не все сотрудники проекта */
  private?: boolean
}

export type Priority = 'normal' | 'urgent' | 'critical'
export const PRIORITIES: Priority[] = ['normal', 'urgent', 'critical']
export const PRIORITY_LABELS: Record<Priority, string> = { normal: tr('Обычный'), urgent: tr('Срочно'), critical: tr('Критично') }

export type PlaceMode = 'project' | 'floors' | 'rooms' | 'room_type' | 'area'
export const PLACE_MODES: { value: PlaceMode; label: string }[] = [
  { value: 'project', label: tr('Весь проект') },
  { value: 'floors', label: tr('Этажи') },
  { value: 'rooms', label: tr('Помещения') },
  { value: 'room_type', label: tr('Тип номера') },
  { value: 'area', label: tr('Зона или система') },
]
export interface PlaceValue {
  mode: PlaceMode
  ids?: string[]
  room_type_id?: string
  /** Название рядом с id: подрядчику справочник типов номеров не виден */
  room_type_name?: string
  text?: string
}
export interface RecipientsValue {
  orgs: string[]
  users: string[]
}
export type Answers = Record<string, unknown>

export interface BlockDef {
  type: FieldType
  label: string
  hint: string
  icon: LucideIcon
  /** Готовый блок: в форме не больше одного */
  smart?: boolean
}

export const BLOCKS: BlockDef[] = [
  { type: 'subject', label: tr('Тема'), hint: tr('Коротко о чём форма — видна в списке. Есть в каждой форме'), icon: Type, smart: true },
  { type: 'discipline', label: tr('Вид работ'), hint: tr('Направление проекта; по нему подбираются подрядчики'), icon: Network, smart: true },
  { type: 'location', label: tr('Место'), hint: tr('Весь проект, этажи, помещения, тип номера или зона'), icon: MapPin, smart: true },
  { type: 'priority', label: tr('Приоритет'), hint: tr('Обычный, срочно, критично'), icon: Flag, smart: true },
  { type: 'due', label: tr('Срок выполнения'), hint: tr('Просроченное выделяется в списке'), icon: CalendarClock, smart: true },
  { type: 'attachments', label: tr('Вложения'), hint: tr('Файлы с компьютера, фото и документы проекта'), icon: Paperclip, smart: true },
  { type: 'recipients', label: tr('Получатели'), hint: tr('Подрядчики по этажам и люди, которым уйдёт форма'), icon: Send, smart: true },
  { type: 'budget', label: tr('Позиция бюджета'), hint: tr('Номер и название статьи бюджета, без сумм. Подрядчики не видят'), icon: Wallet, smart: true },
  { type: 'leave', label: tr('Отпуск'), hint: tr('Даты, дни и остаток за год. Остаток считается сам'), icon: TreePalm, smart: true },
  { type: 'section', label: tr('Заголовок раздела'), hint: tr('Делит форму на части'), icon: Heading },
  { type: 'text', label: tr('Строка'), hint: tr('Короткий ответ'), icon: TextCursorInput },
  { type: 'textarea', label: tr('Текст'), hint: tr('Длинный ответ в несколько строк'), icon: AlignLeft },
  { type: 'number', label: tr('Число'), hint: tr('Количество, размер'), icon: Hash },
  { type: 'date', label: tr('Дата'), hint: tr('День в календаре'), icon: CalendarDays },
  { type: 'select', label: tr('Один из списка'), hint: tr('Выбрать один вариант'), icon: CircleDot },
  { type: 'multiselect', label: tr('Несколько из списка'), hint: tr('Отметить подходящие варианты'), icon: ListChecks },
  { type: 'checkbox', label: tr('Галочка'), hint: tr('Да или нет'), icon: CheckSquare },
  { type: 'table', label: tr('Таблица'), hint: tr('Строки с вашими столбцами'), icon: Table2 },
  { type: 'person', label: tr('Человек'), hint: tr('Участник проекта'), icon: User },
]
export const blockDef = (type: FieldType) => BLOCKS.find((b) => b.type === type)!

/** Название нового блока хранится по-русски, а показывается через `trData` — каждый видит его на своём языке. */
const STORED_LABELS: Record<FieldType, string> = {
  subject: 'Тема',
  discipline: 'Вид работ',
  location: 'Место',
  priority: 'Приоритет',
  due: 'Срок выполнения',
  attachments: 'Вложения',
  recipients: 'Получатели',
  budget: 'Позиция бюджета',
  leave: 'Отпуск',
  section: 'Заголовок раздела',
  text: 'Строка',
  textarea: 'Текст',
  number: 'Число',
  date: 'Дата',
  select: 'Один из списка',
  multiselect: 'Несколько из списка',
  checkbox: 'Галочка',
  table: 'Таблица',
  person: 'Человек',
}

export const newId = () => `f_${Math.random().toString(36).slice(2, 9)}`

export function newField(type: FieldType): FormField {
  const f: FormField = { id: newId(), type, label: STORED_LABELS[type] }
  if (type === 'subject' || type === 'leave') f.required = true
  if (type === 'leave') f.limits = { ...DEFAULT_LIMITS }
  if (type === 'select' || type === 'multiselect') f.options = [1, 2].map((n) => ({ id: newId(), label: tr('Вариант {{n}}', { n }) }))
  if (type === 'table') f.columns = [1, 2].map((n) => ({ id: newId(), label: tr('Столбец {{n}}', { n }) }))
  return f
}

/** Заполнено ли поле — те же правила, что в базе (`private.form_filled`). */
export function isFilled(f: FormField, v: unknown, files: number): boolean {
  if (f.type === 'section') return true
  if (f.type === 'attachments') return files > 0
  if (v === null || v === undefined) return false
  if (f.type === 'checkbox') return v === true
  if (f.type === 'multiselect' || f.type === 'table' || f.type === 'budget') return Array.isArray(v) && v.length > 0
  if (f.type === 'leave') return leaveProblem(v as LeaveValue) === null
  if (f.type === 'recipients') {
    const r = v as Partial<RecipientsValue>
    return (r.orgs?.length ?? 0) + (r.users?.length ?? 0) > 0
  }
  if (f.type === 'location') {
    const p = v as PlaceValue
    if (p.mode === 'project') return true
    if (p.mode === 'floors' || p.mode === 'rooms') return (p.ids?.length ?? 0) > 0
    if (p.mode === 'room_type') return !!p.room_type_id
    return !!p.text?.trim()
  }
  return String(v).trim() !== ''
}
/** Обязательно всегда, как бы форму ни собрали */
export const alwaysRequired = (f: FormField) => f.type === 'subject' || f.type === 'leave'
export const missingFields = (schema: FormSchema, data: Answers, files: number) =>
  schema.fields.filter((f) => (f.required || alwaysRequired(f)) && !isFilled(f, data[f.id], files) && !(f.type === 'subject' && leaveField(schema)))

/** Потребует ли форма согласования при таких ответах. */
export function needsApproval(schema: FormSchema, data: Answers): boolean {
  const a = schema.approval
  if (a.mode === 'always') return true
  if (a.mode !== 'when' || !a.field) return false
  const v = data[a.field]
  const picked = Array.isArray(v) ? v : [v]
  return picked.some((x) => a.options?.includes(String(x)))
}

/** Роли из образца находим по коду и названию: в каждой компании они свои, а название показывается на языке пользователя. */
const SI_ROLES = [/coordinator/i, /architect/i, /mechanical/i, /electrical|low-current|low_current/i, /site supervisor/i, /^(chief_engineer|designer) /]

/**
 * Образец Site Instruction. Подписи хранятся по-русски и переводятся при показе (`trData`), поэтому каждый видит форму на своём языке.
 */
export function siteInstructionSample(roles: { id: string; code: string; name: string }[]): { name: string; prefix: string; description: string; schema: FormSchema } {
  const opt = (id: string, label: string): FieldOption => ({ id, label })
  return {
    name: 'Site Instruction',
    prefix: 'SI',
    description: 'Письменное указание на площадку: что сделать, где и кому',
    schema: {
      flow: 'execution',
      fields: [
        { id: 'subject', type: 'subject', label: 'Тема', required: true },
        {
          id: 'kind',
          type: 'select',
          label: 'Тип указания',
          required: true,
          half: true,
          options: [
            opt('routine', 'Рабочее указание'),
            opt('technical', 'Техническое изменение'),
            opt('stop', 'Остановить работы'),
            opt('release', 'Возобновить работы'),
          ],
        },
        { id: 'discipline', type: 'discipline', label: 'Вид работ', half: true },
        { id: 's_place', type: 'section', label: 'Где выполнить' },
        { id: 'place', type: 'location', label: 'Место', required: true },
        { id: 's_text', type: 'section', label: 'Что сделать' },
        { id: 'instruction', type: 'textarea', label: 'Указание', required: true, help: 'Изменение утверждённого проекта нельзя выполнять до согласования' },
        { id: 'drawing', type: 'text', label: 'Чертёж или документ', help: 'Например, ARC-017 / Rev.04' },
        { id: 'budget', type: 'budget', label: 'Позиция бюджета' },
        { id: 'priority', type: 'priority', label: 'Приоритет', required: true, half: true },
        { id: 'due', type: 'due', label: 'Выполнить до', half: true },
        { id: 's_files', type: 'section', label: 'Вложения' },
        { id: 'files', type: 'attachments', label: 'Чертежи, фото, схемы' },
        { id: 's_to', type: 'section', label: 'Кому' },
        { id: 'to', type: 'recipients', label: 'Получатели' },
      ],
      approval: { mode: 'when', field: 'kind', options: ['technical'], roles: [] },
      recipients: { roles: roles.filter((r) => SI_ROLES.some((re) => re.test(`${r.code} ${r.name}`))).map((r) => r.id) },
    },
  }
}

/** Кто решает по отпускам: руководитель и кадры, если такие роли в компании есть */
const LEAVE_ROLES = /^project_manager |\bhr\b|human resources|кадр|персонал/i

/** Готовое заявление на отпуск — по бланку Geverse. Закрытое: в нём личный номер сотрудника. */
export function leaveSample(roles: { id: string; code: string; name: string }[]): { name: string; prefix: string; description: string; schema: FormSchema } {
  return {
    name: 'Заявление на отпуск',
    prefix: 'LV',
    description: 'Отпуск с оплатой и без. Остаток дней считается сам',
    schema: {
      flow: 'register',
      private: true,
      fields: [
        { id: 'subject', type: 'subject', label: 'Тема', required: true },
        { id: 'company', type: 'text', label: 'Название компании / службы', required: true, half: true },
        { id: 'personal', type: 'text', label: 'Личный номер', required: true, half: true },
        { id: 'leave', type: 'leave', label: 'Отпуск', required: true, limits: { ...DEFAULT_LIMITS } },
      ],
      approval: { mode: 'always', roles: roles.filter((r) => LEAVE_ROLES.test(`${r.code} ${r.name}`)).map((r) => r.id) },
      recipients: { roles: [] },
    },
  }
}

export const emptySchema = (): FormSchema => ({ flow: 'execution', fields: [newField('subject')], approval: { mode: 'none', roles: [] }, recipients: { roles: [] } })
