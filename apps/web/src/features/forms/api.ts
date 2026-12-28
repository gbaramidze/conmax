import { queryOptions } from '@tanstack/react-query'
import { uploadProjectFile } from '@/features/activity/api'
import type { CatalogItem } from '@/features/boards/api'
import type { Answers, FormSchema, Priority } from '@/features/forms/schema'
import { fetchAll } from '@/lib/fetch-all'
import type { CbsItem } from '@/features/budget/api'
import { supabase } from '@/lib/supabase'
import { tr } from '@/lib/tr'

export type FormStatus = 'draft' | 'approval' | 'issued' | 'in_progress' | 'done' | 'closed' | 'cancelled'
export const FORM_STATUSES: Record<FormStatus, string> = {
  draft: tr('Черновик'),
  approval: tr('На согласовании'),
  issued: tr('Выдано'),
  in_progress: tr('В работе'),
  done: tr('Выполнено, проверить'),
  closed: tr('Закрыто'),
  cancelled: tr('Отменено'),
}
const statusClass = (s: FormStatus) =>
  ({
    draft: 'bg-muted text-muted-foreground',
    approval: 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300',
    issued: 'border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300',
    in_progress: 'border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300',
    done: 'border-violet-500/40 bg-violet-500/10 text-violet-800 dark:text-violet-300',
    closed: 'border-green-600/40 bg-green-600/10 text-green-800 dark:text-green-300',
    cancelled: 'bg-muted text-muted-foreground line-through',
  })[s]
export type StatusSource = Pick<FormRow, 'status' | 'flow' | 'approved_at' | 'rejected_at'>
/** Статус словами: отказ отличается от отмены, а согласованную запись без исполнения не называем «Выдано». */
export function formStatus(r: StatusSource): { label: string; className: string } {
  if (r.status === 'cancelled' && r.rejected_at) return { label: tr('Отказано'), className: 'border-destructive/40 bg-destructive/10 text-destructive' }
  if (r.status === 'issued' && r.flow === 'register' && r.approved_at) return { label: tr('Согласовано'), className: statusClass('closed') }
  return { label: FORM_STATUSES[r.status], className: statusClass(r.status) }
}
/** «Только записать и разослать» после выдачи закончена: выполнять и закрывать там нечего. */
export const isOpenForm = (r: Pick<FormRow, 'status' | 'flow'>) => r.status !== 'closed' && r.status !== 'cancelled' && !(r.status === 'issued' && r.flow === 'register')

export interface FormTemplate {
  id: string
  name: string
  description: string
  prefix: string
  schema: FormSchema
  status: 'draft' | 'active' | 'archived'
  updated_at: string
}
export const formTemplatesQuery = (projectId: string) =>
  queryOptions({
    queryKey: ['forms', projectId, 'templates'],
    queryFn: async () => {
      const { data, error } = await supabase.from('form_templates').select('id, name, description, prefix, schema, status, updated_at').eq('project_id', projectId).order('name')
      if (error) throw error
      return data as unknown as FormTemplate[]
    },
  })

interface Person {
  id: string
  full_name: string
  avatar_path: string | null
}
export interface FormRow {
  id: string
  template_id: string
  template_name: string
  key: string | null
  title: string
  status: FormStatus
  priority: Priority | null
  due_date: string | null
  discipline_id: string | null
  whole_project: boolean
  location_ids: string[]
  created_by: string
  created_at: string
  issued_at: string | null
  approved_at: string | null
  /** Согласующий отказал */
  rejected_at: string | null
  author: Person | null
  flow: FormSchema['flow'] | null
  private: boolean | null
  /** Роли, которые согласуют; пусто — все с правом form.approve */
  approvers: string[] | null
  recipients: { user_id: string; acked_at: string | null }[]
}
export const formsQuery = (projectId: string) =>
  queryOptions({
    queryKey: ['forms', projectId, 'list'],
    queryFn: () =>
      fetchAll<FormRow>(
        (from, to) =>
          supabase
            .from('form_records')
            .select(
              'id, template_id, template_name, key, title, status, priority, due_date, discipline_id, whole_project, location_ids, created_by, created_at, issued_at, approved_at, rejected_at, flow:schema->>flow, private:schema->private, approvers:schema->approval->roles, author:users!created_by(id, full_name, avatar_path), recipients:form_recipients(user_id, acked_at)',
            )
            .eq('project_id', projectId)
            .order('created_at', { ascending: false })
            .order('id')
            .range(from, to) as never,
      ),
  })

export interface FormFile {
  file_id: string
  document_id: string | null
  name: string
  file: { id: string; name: string; mime: string; size_bytes: number; storage_key: string } | null
}
export interface FormEvent {
  id: string
  action: string
  note: string
  created_at: string
  actor: Person | null
}
export interface FormRecord extends Omit<FormRow, 'recipients' | 'flow' | 'private' | 'approvers'> {
  project_id: string
  schema: FormSchema
  data: Answers
  closed_at: string | null
  files: FormFile[]
  events: FormEvent[]
  recipients: { user_id: string; organization_id: string | null; source: 'role' | 'duty' | 'manual' | 'org'; acked_at: string | null; user: Person | null }[]
  orgs: { organization_id: string; organization: { name: string } | null }[]
}
export const formQuery = (projectId: string, id: string) =>
  queryOptions({
    queryKey: ['forms', projectId, 'record', id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('form_records')
        .select(
          `*, author:users!created_by(id, full_name, avatar_path),
           files:form_files(file_id, document_id, name, position, file:files(id, name, mime, size_bytes, storage_key)),
           events:form_events(id, action, note, created_at, actor:users!actor_id(id, full_name, avatar_path)),
           recipients:form_recipients(user_id, organization_id, source, acked_at, user:users!user_id(id, full_name, avatar_path)),
           orgs:form_record_orgs(organization_id, organization:organizations(name))`,
        )
        .eq('project_id', projectId)
        .eq('id', id)
        .order('position', { referencedTable: 'form_files' })
        .order('created_at', { referencedTable: 'form_events' })
        .maybeSingle()
      if (error) throw error
      return data as unknown as FormRecord | null
    },
  })

export interface FloorDuty {
  id: string
  organization_id: string | null
  user_id: string | null
  discipline_id: string | null
  whole_project: boolean
  location_ids: string[]
  note: string
  organization: { name: string } | null
  user: Person | null
}
export const floorDutiesQuery = (projectId: string) =>
  queryOptions({
    queryKey: ['forms', projectId, 'duties'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('floor_duties')
        .select('id, organization_id, user_id, discipline_id, whole_project, location_ids, note, organization:organizations(name), user:users!user_id(id, full_name, avatar_path)')
        .eq('project_id', projectId)
        .order('created_at')
      if (error) throw error
      return data as unknown as FloorDuty[]
    },
  })

export interface FormBudgetItem extends CbsItem {
  /** Статью удалили из бюджета: в старой форме она читается, выбрать её уже нельзя */
  deleted: boolean
}
/** Статьи бюджета для форм: код и названия без сумм. Подрядчику база отдаёт пустой список. */
export const formBudgetQuery = (projectId: string) =>
  queryOptions({
    queryKey: ['forms', projectId, 'budget'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('form_budget_items', { p_project: projectId })
      if (error) throw error
      return data.map((i): FormBudgetItem => ({ ...i, cost_type: 'other' }))
    },
  })

export const formSuggestQuery = (projectId: string, whole: boolean, locations: string[], discipline: string | null) =>
  queryOptions({
    queryKey: ['forms', projectId, 'suggest', whole, locations, discipline],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('form_suggest', { p_project: projectId, p_whole: whole, p_locations: locations, p_discipline: discipline ?? undefined })
      if (error) throw error
      return {
        orgs: data.flatMap((d) => (d.organization_id ? [d.organization_id] : [])),
        users: data.flatMap((d) => (d.user_id ? [d.user_id] : [])),
      }
    },
  })

// ---- запись
export async function saveTemplate(projectId: string, t: Omit<FormTemplate, 'id' | 'updated_at'> & { id: string | null }): Promise<string> {
  const { data, error } = await supabase.rpc('form_template_save', {
    p_project: projectId,
    p_id: t.id as never,
    p_name: t.name,
    p_prefix: t.prefix,
    p_description: t.description,
    p_schema: t.schema as never,
    p_status: t.status,
  })
  if (error) throw error
  return data
}
export async function deleteTemplate(id: string) {
  const { error } = await supabase.rpc('form_template_delete', { p_id: id })
  if (error) throw error
}
export async function saveForm(input: { template: string | null; id: string | null; data: Answers; files: FormFile[] }): Promise<string> {
  const { data, error } = await supabase.rpc('form_save', {
    p_template: input.template as never,
    p_id: input.id as never,
    p_data: input.data as never,
    p_files: input.files.map((f) => ({ file_id: f.file_id, document_id: f.document_id, name: f.name })) as never,
  })
  if (error) throw error
  return data
}
export async function submitForm(id: string): Promise<'issued' | 'approval'> {
  const { data, error } = await supabase.rpc('form_submit', { p_id: id })
  if (error) throw error
  return data as 'issued' | 'approval'
}
export async function deleteForm(id: string) {
  const { error } = await supabase.rpc('form_delete', { p_id: id })
  if (error) throw error
}
export type FormAction = 'ack' | 'approve' | 'return' | 'start' | 'done' | 'reopen' | 'close' | 'cancel'
export async function stepForm(id: string, action: FormAction, note = '', checked = false) {
  const { error } = await supabase.rpc('form_step', { p_id: id, p_action: action, p_note: note, p_checked: checked })
  if (error) throw error
}
export async function saveDuty(projectId: string, d: Pick<FloorDuty, 'organization_id' | 'user_id' | 'discipline_id' | 'whole_project' | 'location_ids'> & { id: string | null }) {
  const { error } = await supabase.rpc('floor_duty_save', {
    p_project: projectId,
    p_id: d.id as never,
    p_org: d.organization_id as never,
    p_user: d.user_id as never,
    p_discipline: d.discipline_id as never,
    p_whole: d.whole_project,
    p_locations: d.location_ids,
  })
  if (error) throw error
}
export async function deleteDuty(id: string) {
  const { error } = await supabase.rpc('floor_duty_delete', { p_id: id })
  if (error) throw error
}

/** Загружает файл с компьютера и возвращает вложение для формы. */
export async function uploadFormFile(projectId: string, tenantId: string, file: File): Promise<FormFile> {
  const id = await uploadProjectFile(projectId, tenantId, file)
  return { file_id: id, document_id: null, name: file.name, file: null }
}
/** Выбранное из файлов проекта → вложения. У документа берётся действующая версия: именно она уйдёт получателям. */
export async function pickedToFiles(items: CatalogItem[]): Promise<FormFile[]> {
  const docs = items.flatMap((i) => (i.document_id ? [i.document_id] : []))
  const byDoc = new Map<string, string>()
  if (docs.length) {
    const { data, error } = await supabase.from('documents').select('id, version:document_versions!documents_current_version_fk(file_id)').in('id', docs)
    if (error) throw error
    for (const d of data as unknown as { id: string; version: { file_id: string } | null }[]) if (d.version) byDoc.set(d.id, d.version.file_id)
  }
  return items.flatMap((i) => {
    const fileId = i.document_id ? byDoc.get(i.document_id) : i.file_id
    return fileId ? [{ file_id: fileId, document_id: i.document_id, name: i.file_name ?? i.title, file: null }] : []
  })
}

const ERRORS: Record<string, string> = {
  form_required: tr('Заполните обязательные поля.'),
  form_note_required: tr('Напишите причину.'),
  form_check_required: tr('Подтвердите, что работа проверена.'),
  form_step_denied: tr('Этот шаг вам недоступен.'),
  form_step_invalid: tr('Форма уже изменилась. Обновите страницу.'),
  form_not_draft: tr('Форма уже отправлена. Обновите страницу.'),
  form_prefix_invalid: tr('Приставка номера — от 1 до 8 заглавных латинских букв и цифр, первая — буква.'),
  form_prefix_taken: tr('Такая приставка уже есть у другой формы проекта.'),
  form_prefix_used: tr('Приставку нельзя сменить: по ней уже выданы номера.'),
  form_subject_required: tr('В форме должен быть блок «Тема».'),
  form_options_required: tr('Добавьте варианты ответа в поля со списком.'),
  form_columns_required: tr('Добавьте столбцы в таблицу.'),
  form_name_required: tr('Назовите форму.'),
  form_has_records: tr('По форме уже есть записи. Её можно убрать в архив.'),
  user_not_member: tr('Этого человека нет среди участников проекта.'),
  form_schema_invalid: tr('У каждого блока должно быть название.'),
}
export function formError(e: unknown): string {
  const m = String((e as { message?: string } | null)?.message ?? '')
  const key = Object.keys(ERRORS).find((k) => m.includes(k))
  if (key) return ERRORS[key]
  if ((e as { code?: string } | null)?.code === '42501') return tr('Недостаточно прав для этого действия.')
  return tr('Не удалось сохранить. Проверьте связь и повторите.')
}
