import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { disciplinesQuery } from '@/features/disciplines/api'
import { itemLabel } from '@/features/budget/lookahead-model'
import { formBudgetQuery, type FormBudgetItem } from '@/features/forms/api'
import { LeaveSummary, LEAVE_KINDS } from '@/features/forms/leave-view'
import type { LeaveValue } from '@/features/forms/leave'
import { PRIORITY_LABELS, type Answers, type FormField, type FormSchema, type PlaceValue, type Priority } from '@/features/forms/schema'
import { locationsQuery, orderKey, type LocationRow } from '@/features/locations/api'
import { projectMembersQuery } from '@/features/projects/api'
import { currentLocale } from '@/lib/i18n'
import { tr, trData } from '@/lib/tr'
import { cn } from '@/lib/utils'

/** Места коротко: этажи подряд сворачиваются — «Этажи 3–13, 15»; если корпусов несколько, перед этажами стоит корпус. */
export function placesText(ids: string[], rows: LocationRow[]): string {
  const byPath = new Map(rows.map((r) => [r.path, r]))
  const set = new Set(ids)
  const groups = new Map<string, LocationRow[]>()
  for (const r of rows) {
    if (!set.has(r.id)) continue
    const key = r.path.split('.').slice(0, -1).join('.')
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  const several = new Set(rows.filter((r) => r.kind === 'floor').map((r) => r.parent_id)).size > 1
  return [...groups.entries()]
    .map(([key, list]) => {
      list.sort((a, b) => orderKey(a) - orderKey(b))
      const numbers = list.flatMap((r) => (r.kind === 'floor' && /^F0*\d+$/.test(r.code) ? [Number(r.code.slice(1))] : [])).sort((a, b) => a - b)
      const other = list.filter((r) => !(r.kind === 'floor' && /^F0*\d+$/.test(r.code))).map((r) => trData(r.name))
      const parts: string[] = []
      if (numbers.length === 1) parts.push(tr('Этаж {{n}}', { n: numbers[0] }))
      else if (numbers.length > 1) {
        const ranges: string[] = []
        for (let i = 0; i < numbers.length; i++) {
          let j = i
          while (numbers[j + 1] === numbers[j] + 1) j++
          ranges.push(j - i > 1 ? `${numbers[i]}–${numbers[j]}` : numbers.slice(i, j + 1).join(', '))
          i = j
        }
        parts.push(tr('Этажи {{list}}', { list: ranges.join(', ') }))
      }
      parts.push(...other)
      const parent = byPath.get(key)
      const where = parent ? key.split('.').map((_, i, a) => trData(byPath.get(a.slice(0, i + 1).join('.'))?.name)).filter(Boolean).join(' › ') : ''
      return parent && (several || parent.kind === 'floor') ? `${where}: ${parts.join(', ')}` : parts.join(', ')
    })
    .join('; ')
}

/** Позиция бюджета: номер, название и раздел — названия внутри разделов повторяются («Rooms», «Lobby»). */
export function budgetItemText(id: string, items: FormBudgetItem[]): string {
  const it = items.find((i) => i.id === id)
  if (!it) return ''
  const parent = items.find((i) => i.id === it.parent_id)
  const name = `${it.code} ${itemLabel(it, it).main}`
  return parent ? `${name} (${itemLabel(parent, parent).main})` : name
}

/** Переводит ответ в текст: одинаково для карточки и PDF. Пустая строка — не заполнено. */
export function useAnswerText(projectId: string, schema: FormSchema) {
  const { data: rows } = useQuery(locationsQuery(projectId))
  const { data: disciplines } = useQuery(disciplinesQuery(projectId))
  const { data: members } = useQuery(projectMembersQuery(projectId))
  const { data: budget } = useQuery({ ...formBudgetQuery(projectId), enabled: schema.fields.some((f) => f.type === 'budget') })
  return useMemo(() => {
    const dateFmt = new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'long', year: 'numeric' })
    return (f: FormField, v: unknown): string => {
      if (v === null || v === undefined || v === '') return ''
      const option = (id: unknown) => trData(f.options?.find((o) => o.id === id)?.label)
      switch (f.type) {
        case 'select':
          return option(v)
        case 'multiselect':
          return (v as string[]).map(option).filter(Boolean).join(', ')
        case 'checkbox':
          return v === true ? tr('Да') : tr('Нет')
        case 'date':
        case 'due':
          return dateFmt.format(new Date(`${String(v)}T00:00:00`))
        case 'priority':
          return PRIORITY_LABELS[v as Priority] ?? ''
        case 'discipline':
          return trData(disciplines?.find((d) => d.id === v)?.name)
        case 'budget':
          return (v as string[]).map((id) => budgetItemText(id, budget ?? [])).filter(Boolean).join('\n')
        case 'leave': {
          const l = v as LeaveValue
          if (!l.from || !l.to) return ''
          const day = (s: string) => dateFmt.format(new Date(`${s}T00:00:00`))
          return [`${day(l.from)} — ${day(l.to)}`, ...LEAVE_KINDS.map((k) => `${k.label}: ${l[k.kind] ?? 0}`)].join('\n')
        }
        case 'person':
          return members?.find((m) => m.user?.id === v)?.user?.full_name ?? ''
        case 'location': {
          const p = v as PlaceValue
          if (p.mode === 'project') return tr('Весь проект')
          if (p.mode === 'room_type') return p.room_type_name ? tr('Все номера типа «{{name}}»', { name: p.room_type_name }) : ''
          if (p.mode === 'area') return p.text ?? ''
          return placesText(p.ids ?? [], rows ?? [])
        }
        case 'number':
          return Number.isFinite(Number(v)) ? new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 6 }).format(Number(v)) : String(v)
        default:
          return typeof v === 'string' ? v : ''
      }
    }
  }, [rows, disciplines, members, budget])
}

/** Вложения и получатели показывает сама карточка, тема стоит в её заголовке. */
const ELSEWHERE = new Set(['attachments', 'recipients', 'subject'])

/** Поля, которые есть что показать: пустые пропускаем, заголовок без содержимого — тоже. */
export function visibleFields(schema: FormSchema, data: Answers, text: (f: FormField, v: unknown) => string): FormField[] {
  const shown = schema.fields.filter((f) => {
    if (ELSEWHERE.has(f.type)) return false
    if (f.type === 'section') return true
    if (f.type === 'table') return Array.isArray(data[f.id]) && (data[f.id] as unknown[]).length > 0
    return text(f, data[f.id]) !== ''
  })
  return shown.filter((f, i) => f.type !== 'section' || (shown[i + 1] && shown[i + 1].type !== 'section'))
}

export function FormAnswers({ projectId, schema, data, recordId, cancelled }: { projectId: string; schema: FormSchema; data: Answers; recordId: string; cancelled: boolean }) {
  const text = useAnswerText(projectId, schema)
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {visibleFields(schema, data, text).map((f) => {
        if (f.type === 'section')
          return (
            <h3 key={f.id} className="border-t pt-4 text-sm font-semibold first:border-0 first:pt-0 sm:col-span-2">
              {trData(f.label)}
            </h3>
          )
        return (
          <div key={f.id} className={cn('flex min-w-0 flex-col gap-0.5', !f.half && 'sm:col-span-2')}>
            <dt className="text-xs text-muted-foreground">{trData(f.label)}</dt>
            <dd className={cn('whitespace-pre-wrap', f.type === 'textarea' ? 'max-w-prose text-base' : 'text-sm')}>
              {f.type === 'leave' ? (
                <LeaveSummary projectId={projectId} recordId={recordId} limits={f.limits} value={data[f.id] as LeaveValue} balance={!cancelled} />
              ) : f.type === 'table' ? (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full min-w-[24rem] text-sm">
                    <thead>
                      <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                        {(f.columns ?? []).map((c) => (
                          <th key={c.id} className="px-2 py-1.5 font-medium">
                            {trData(c.label)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(data[f.id] as string[][]).map((r, i) => (
                        <tr key={i} className="border-b last:border-0">
                          {(f.columns ?? []).map((c, k) => (
                            <td key={c.id} className="px-2 py-1.5">
                              {r[k]}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                text(f, data[f.id])
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
