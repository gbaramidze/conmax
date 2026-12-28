import { useQuery } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { DatePicker } from '@/components/ui/date-picker'
import { meQuery } from '@/features/auth/api'
import { DEFAULT_LIMITS, leaveLeft, leaveLength, leaveProblem, leaveUsedQuery, leaveWorkdays, withPeriod, type LeaveKind, type LeaveLimits, type LeaveValue } from '@/features/forms/leave'
import { projectMembersQuery } from '@/features/projects/api'
import { currentLocale } from '@/lib/i18n'
import { tr, trData } from '@/lib/tr'
import { cn } from '@/lib/utils'

export const LEAVE_KINDS: { kind: LeaveKind; label: string }[] = [
  { kind: 'paid', label: tr('Оплачиваемый отпуск') },
  { kind: 'unpaid', label: tr('Отпуск без оплаты') },
]
const PROBLEMS = {
  dates: tr('Выберите первый и последний день отпуска.'),
  order: tr('Последний день раньше первого.'),
  days: tr('Укажите, сколько дней отпуска вы берёте.'),
  many: tr('Дней больше, чем в выбранном периоде.'),
}

/** Остаток по одному виду отпуска. Поле ввода передаёт заполнение, в карточке вместо него число. */
function Balance({ kind, label, value, limits, used, waiting, year, input }: { kind: LeaveKind; label: string; value: LeaveValue; limits: LeaveLimits; used?: LeaveLimits; waiting?: number; year: number; input?: ReactNode }) {
  const left = used ? leaveLeft(kind, value, limits, used) : null
  const row = 'flex items-baseline justify-between gap-3'
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border p-3 text-sm">
      <p className="font-medium">{label}</p>
      {input}
      <dl className="flex flex-col gap-1">
        <div className={row}>
          <dt className="min-w-0 text-muted-foreground">{tr('Лимит на {{year}} год', { year })}</dt>
          <dd className="tabular-nums">{limits[kind]}</dd>
        </div>
        <div className={row}>
          <dt className="min-w-0 text-muted-foreground">{tr('Уже согласовано')}</dt>
          <dd className="tabular-nums">{used ? used[kind] : '…'}</dd>
        </div>
        {!input && (
          <div className={row}>
            <dt className="min-w-0 text-muted-foreground">{tr('Запрошено')}</dt>
            <dd className="font-medium tabular-nums">{value[kind] ?? 0}</dd>
          </div>
        )}
        <div className={cn(row, 'border-t pt-1')}>
          <dt className="min-w-0">{tr('Останется')}</dt>
          <dd className={cn('text-base font-semibold tabular-nums', left !== null && left < 0 && 'text-destructive')}>{left ?? '…'}</dd>
        </div>
      </dl>
      {left !== null && left < 0 && (value[kind] ?? 0) > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-destructive">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {tr('Больше остатка, дней: {{n}}. Решит согласующий.', { n: -left })}
        </p>
      )}
      {!!waiting && <p className="text-xs text-muted-foreground">{tr('В других заявлениях на согласовании, дней: {{n}}', { n: waiting })}</p>}
    </div>
  )
}

const yearOf = (v: LeaveValue) => Number((v.from ?? new Date().toLocaleDateString('sv')).slice(0, 4))

/** Заполнение: даты, дни и остаток, который пересчитывается сразу. */
export function LeaveInput({ id, projectId, limits = DEFAULT_LIMITS, value, onChange, invalid }: { id: string; projectId: string; limits?: LeaveLimits; value: LeaveValue; onChange: (v: LeaveValue) => void; invalid?: boolean }) {
  const { data: me } = useQuery(meQuery)
  const { data: members } = useQuery(projectMembersQuery(projectId))
  const year = yearOf(value)
  const { data: used } = useQuery(leaveUsedQuery(projectId, year, null))
  const role = trData(members?.find((m) => m.user?.id === me?.id)?.role?.name)
  const problem = leaveProblem(value)
  // пока человек не нажал «Отправить», говорим только об ошибке, а не о незаполненном
  const show = problem && (invalid || problem === 'order' || problem === 'many')
  const length = leaveLength(value)
  return (
    <div className="flex flex-col gap-4">
      {me && (
        <p className="text-sm">
          <span className="text-muted-foreground">{tr('Сотрудник')}:</span> {me.full_name}
          {role && `, ${role}`}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-from`} className="text-sm">
            {tr('Дата начала отпуска')}
          </label>
          <DatePicker id={`${id}-from`} aria-label={tr('Дата начала отпуска')} value={value.from ?? ''} onChange={(d) => onChange(withPeriod(value, { from: d || undefined, to: value.to }))} />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-to`} className="text-sm">
            {tr('Дата окончания отпуска')}
          </label>
          <DatePicker id={`${id}-to`} aria-label={tr('Дата окончания отпуска')} min={value.from} value={value.to ?? ''} onChange={(d) => onChange(withPeriod(value, { from: value.from, to: d || undefined }))} />
        </div>
      </div>
      {length > 0 && <p className="text-sm text-muted-foreground">{tr('Календарных дней: {{a}}, из них будних: {{b}}. Праздники не вычтены.', { a: length, b: leaveWorkdays(value) })}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        {LEAVE_KINDS.map(({ kind, label }) => (
          <Balance
            key={kind}
            kind={kind}
            label={label}
            value={value}
            limits={limits}
            used={used}
            waiting={used?.waiting[kind]}
            year={year}
            input={
              <label className="flex flex-col gap-1.5">
                {tr('Сколько дней')}
                <input
                  inputMode="numeric"
                  maxLength={3}
                  aria-invalid={!!show && problem !== 'dates' && problem !== 'order'}
                  value={value[kind] ?? ''}
                  onChange={(e) => {
                    const n = e.target.value.replace(/\D/g, '')
                    onChange({ ...value, [kind]: n === '' ? undefined : Number(n) })
                  }}
                  className="h-11 w-full rounded-md border bg-background px-3 text-base tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-10 md:text-sm"
                />
              </label>
            }
          />
        ))}
      </div>
      {show && (
        <p role="alert" className="text-xs font-medium text-destructive">
          {PROBLEMS[problem]}
        </p>
      )}
    </div>
  )
}

/** Отпуск в карточке заявления. У отменённого остаток не показываем: дней он не занимает. */
export function LeaveSummary({ projectId, recordId, limits = DEFAULT_LIMITS, value, balance }: { projectId: string; recordId: string; limits?: LeaveLimits; value: LeaveValue; balance: boolean }) {
  const year = yearOf(value)
  const { data: used } = useQuery({ ...leaveUsedQuery(projectId, year, recordId), enabled: balance })
  const date = new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  const day = (s: string) => date.format(new Date(`${s}T00:00:00Z`))
  if (!value.from || !value.to) return null
  return (
    <div className="flex flex-col gap-3">
      <p className="text-base font-medium">
        {value.from === value.to ? day(value.from) : `${day(value.from)} — ${day(value.to)}`}
        <span className="block text-sm font-normal text-muted-foreground">{tr('Календарных дней: {{a}}, из них будних: {{b}}. Праздники не вычтены.', { a: leaveLength(value), b: leaveWorkdays(value) })}</span>
      </p>
      {balance ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {LEAVE_KINDS.map(({ kind, label }) => (
            <Balance key={kind} kind={kind} label={label} value={value} limits={limits} used={used} waiting={used?.waiting[kind]} year={year} />
          ))}
        </div>
      ) : (
        <p>{LEAVE_KINDS.map(({ kind, label }) => `${label}: ${value[kind] ?? 0}`).join('; ')}</p>
      )}
    </div>
  )
}
