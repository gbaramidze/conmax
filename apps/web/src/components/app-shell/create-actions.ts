import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { CalendarPlus, ClipboardList, FileUp, FolderUp, GanttChart, Layers, ListPlus, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { myPermissionsQuery, projectByCodeQuery } from '@/features/projects/api'
import { DEFAULT_TASK_SEARCH } from '@/features/tasks/api'

export interface CreateAction {
  key: 'task' | 'template' | 'meeting' | 'folder' | 'doc' | 'act' | 'floors'
  icon: LucideIcon
  label: string
  go: () => void
}

/**
 * Что этот человек может создать в проекте — по правам и доступным модулям. Одни и те же действия у кнопки «Создать»
 * на компьютере и у «+» на телефоне: переход в раздел с параметром `create`, раздел сам открывает нужное окно.
 */
export function useCreateActions(code: string | undefined) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { data: project } = useQuery({ ...projectByCodeQuery(code ?? ''), enabled: !!code })
  const { data: perms } = useQuery({ ...myPermissionsQuery(project?.id), enabled: !!project })
  const can = (permission: string) => !!perms?.includes(permission)
  const has = (module: string) => !!project?.modules.includes(module)

  const actions: CreateAction[] = []
  if (code) {
    const params = { code }
    if (can('task.create')) {
      actions.push({ key: 'task', icon: ListPlus, label: t('newTask'), go: () => void navigate({ to: '/projects/$code/tasks', params, search: { ...DEFAULT_TASK_SEARCH, create: 'task' } }) })
      actions.push({ key: 'template', icon: ClipboardList, label: t('taskFromTemplate'), go: () => void navigate({ to: '/projects/$code/tasks', params, search: { ...DEFAULT_TASK_SEARCH, create: 'template' } }) })
    }
    if (can('meeting.create')) actions.push({ key: 'meeting', icon: CalendarPlus, label: t('meeting'), go: () => void navigate({ to: '/projects/$code/meetings', params, search: { create: 'meeting' } }) })
    if (can('document.upload') && has('documents')) {
      actions.push({ key: 'folder', icon: FolderUp, label: t('uploadFolder'), go: () => void navigate({ to: '/projects/$code/documents', params, search: { create: 'folder' } }) })
      actions.push({ key: 'doc', icon: FileUp, label: t('uploadDocument'), go: () => void navigate({ to: '/projects/$code/documents', params, search: { create: 'upload' } }) })
    }
    if (can('schedule.edit') && has('schedule')) {
      actions.push({ key: 'act', icon: GanttChart, label: t('scheduleWork'), go: () => void navigate({ to: '/projects/$code/schedule', params, search: { create: 'task' } }) })
      actions.push({ key: 'floors', icon: Layers, label: t('floorWork'), go: () => void navigate({ to: '/projects/$code/schedule', params, search: { create: 'generate' } }) })
    }
  }
  return { actions, project, can, has, ready: !!perms }
}
