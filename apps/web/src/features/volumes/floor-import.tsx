import { tr } from '@/lib/tr'
import { currentLocale } from '@/lib/i18n'
import { useMutation, useSuspenseQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, HelpCircle } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DatePicker } from '@/components/ui/date-picker'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { disciplinesQuery, flattenDisciplines } from '@/features/disciplines/api'
import { flattenTree, locationLabel, locationsQuery } from '@/features/locations/api'
import { LocationPicker } from '@/features/locations/location-picker'
import { formatQty, importFloorSheet, organizationsListQuery, type FloorImportReport } from '@/features/volumes/api'
import {
  buildRows,
  dateFromFileName,
  floorScopes,
  overPlanRows,
  type FloorSheet,
  type NameMode,
} from '@/features/volumes/floor-sheet'

const SKIP = '__skip__'
const NONE = '__none__'

const todayIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Варианты ответа кнопками-«таблетками» (как в «Позиции на много мест»). */
function Choice<T extends string>({ value, options, onChange }: { value: T | null | undefined; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`min-h-9 rounded-full border px-4 py-1.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring ${value === v ? 'border-foreground bg-muted font-medium' : 'text-muted-foreground'}`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function Question({ answered, children }: { answered: boolean; children: ReactNode }) {
  return (
    <div className={`flex flex-col gap-2 rounded-lg border p-3 text-sm ${answered ? 'bg-card' : 'border-amber-500/50 bg-amber-500/10'}`}>
      <div className="flex items-start gap-2">
        {answered ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-green-600" aria-hidden /> : <HelpCircle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />}
        <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
      </div>
    </div>
  )
}

/**
 * Загрузка сводки подрядчика «работы × этажи»: файл сам раскладывается по этажам проекта,
 * а всё, что нельзя понять однозначно, спрашивается вопросами. Сначала проверка без записи, потом загрузка.
 */
export function FloorImportDialog({
  projectId,
  fileName,
  sheets,
  onClose,
  onDone,
}: {
  projectId: string
  fileName: string
  sheets: FloorSheet[]
  onClose: () => void
  onDone: () => Promise<unknown>
}) {
  const { data: locations } = useSuspenseQuery(locationsQuery(projectId))
  const { data: disciplineRows } = useSuspenseQuery(disciplinesQuery(projectId))
  const { data: orgs } = useSuspenseQuery(organizationsListQuery)
  const disciplines = useMemo(() => flattenDisciplines(disciplineRows), [disciplineRows])
  const byId = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  const placeNodes = useMemo(() => flattenTree(locations).filter((n) => n.kind !== 'room'), [locations])
  const placeName = (id: string | null) => {
    const l = id ? byId.get(id) : null
    return l ? locationLabel(l.path, locations) : tr('Корень структуры')
  }

  const [sheetIdx, setSheetIdx] = useState(0)
  const sheet = sheets[sheetIdx]
  const floorsText = `${sheet.floors[0]}–${sheet.floors[sheet.floors.length - 1]}`

  // --- этажи
  const scopes = useMemo(() => floorScopes(locations, sheet.floors), [locations, sheet])
  const autoScope = scopes.length === 1 || (scopes.length > 1 && scopes[0].count > scopes[1].count) ? scopes[0] : null
  const [scopeChoice, setScopeChoice] = useState<string | null | undefined>(undefined)
  // этажей файла в структуре нет совсем — спрашиваем место для каждого этажа
  const scope = useMemo(
    () =>
      scopes.length === 0
        ? { parentId: null, matches: {} as Record<number, string>, count: 0 }
        : scopeChoice === undefined
          ? autoScope
          : (scopes.find((s) => s.parentId === scopeChoice) ?? null),
    [scopes, scopeChoice, autoScope],
  )
  const [floorAnswers, setFloorAnswers] = useState<Record<number, string>>({})
  const missingFloors = sheet.floors.filter((f) => !scope || !(f in scope.matches))
  const floorLocation = useMemo(() => {
    const m: Record<number, string | null> = {}
    for (const f of sheet.floors) {
      const a = floorAnswers[f]
      m[f] = scope && f in scope.matches ? scope.matches[f] : a && a !== SKIP ? a : null
    }
    return m
  }, [sheet, scope, floorAnswers])

  // --- настройки с разумными значениями по умолчанию
  const altIsGeorgian = !!sheet.nameLabels[1] && /[Ⴀ-ჿ]/.test(sheet.nameLabels[1])
  const [nameMode, setNameMode] = useState<NameMode>(currentLocale().startsWith('ka') && altIsGeorgian ? 'alt' : 'main')
  const [factDate, setFactDate] = useState(dateFromFileName(fileName) ?? todayIso())
  const [contractor, setContractor] = useState(NONE)
  const [sectionDiscipline, setSectionDiscipline] = useState<Record<string, string | null>>(() => {
    const m: Record<string, string | null> = {}
    for (const s of sheet.sections) {
      const keys = [s.code, s.name, s.nameAlt].map((v) => v.trim().toLowerCase()).filter(Boolean)
      m[s.key] = disciplineRows.find((d) => keys.includes(d.code.toLowerCase()) || keys.includes(d.name.toLowerCase()))?.id ?? null
    }
    return m
  })
  const [buildingChoice, setBuildingChoice] = useState<string | null | undefined>(undefined)
  const buildingLocation = buildingChoice === undefined ? (scope?.parentId ?? null) : buildingChoice

  // --- строки, по которым надо решить
  const askRows = sheet.items.filter((i) => i.scope === 'ask')
  const [rowScope, setRowScope] = useState<Record<number, 'floors' | 'building' | 'skip'>>({})
  const [overPlan, setOverPlan] = useState<'keep' | 'raise' | null>(null)
  const [lowerFact, setLowerFact] = useState<'keep' | 'correct' | null>(null)

  const choices = { nameMode, floorLocation, buildingLocation, rowScope, sectionDiscipline, overPlan }
  const rawRows = useMemo(() => buildRows(sheet, { ...choices, overPlan: 'keep' }), [sheet, nameMode, floorLocation, buildingLocation, rowScope, sectionDiscipline]) // eslint-disable-line react-hooks/exhaustive-deps
  const over = useMemo(() => overPlanRows(rawRows), [rawRows])
  const rows = useMemo(() => (overPlan === 'raise' ? buildRows(sheet, choices) : rawRows), [rawRows, overPlan]) // eslint-disable-line react-hooks/exhaustive-deps
  const needsBuilding = sheet.items.some((i) => i.scope === 'building' || (i.scope === 'ask' && rowScope[i.row] === 'building'))

  const unanswered =
    (scope ? 0 : 1) +
    missingFloors.filter((f) => !floorAnswers[f]).length +
    askRows.filter((i) => !rowScope[i.row]).length +
    (over.length > 0 && !overPlan ? 1 : 0) +
    (needsBuilding && !buildingLocation ? 1 : 0)

  const options = { fact_date: factDate, contractor_id: contractor === NONE ? null : contractor, lower_fact: lowerFact ?? 'keep' }
  const signature = JSON.stringify([sheetIdx, rows.length, choices, options.fact_date, options.contractor_id])
  const [checked, setChecked] = useState<{ sig: string; report: FloorImportReport } | null>(null)
  const report = checked?.sig === signature ? checked.report : null
  const needsLower = (report?.fact_lower ?? 0) > 0 && !lowerFact
  const openQuestions = unanswered + (needsLower ? 1 : 0)

  const check = useMutation({
    mutationFn: () => importFloorSheet(projectId, rows, options, true),
    onSuccess: (r) => setChecked({ sig: signature, report: r }),
    onError: () => toast.error(tr('Не удалось проверить файл. Проверьте права на план объёмов.')),
  })
  const run = useMutation({
    mutationFn: () => importFloorSheet(projectId, rows, options, false),
    onSuccess: async (r) => {
      await onDone()
      toast.success(tr('Сводка загружена: новых позиций {{created}}, обновлено {{updated}}, факт по {{fact}} позициям', { created: r.created, updated: r.updated, fact: r.fact_added }))
      onClose()
    },
    onError: () => toast.error(tr('Не удалось загрузить. Проверьте файл ещё раз.')),
  })

  const reasons: Record<string, string> = {
    no_name: tr('нет названия'),
    no_unit: tr('нет единицы измерения'),
    no_qty: tr('нет объёма'),
  }
  const ex = over[0]
  const lowerEx = report?.lower[0]

  return (
    <Dialog open onOpenChange={(o) => !o && !run.isPending && onClose()}>
      <DialogContent className="flex max-h-[92svh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{tr('Сводка по этажам')}</DialogTitle>
          <DialogDescription>
            {tr('Лист «{{sheet}}»: {{items}} работ в {{sections}} разделах, этажи {{floors}}. Получится позиций плана: {{rows}}.', {
              sheet: sheet.sheet,
              items: sheet.items.length,
              sections: sheet.sections.length,
              floors: floorsText,
              rows: rows.length,
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
          {sheets.length > 1 && (
            <div className="flex flex-col gap-2">
              <Label>{tr('Лист файла')}</Label>
              <Select value={String(sheetIdx)} onValueChange={(v) => setSheetIdx(Number(v))}>
                <SelectTrigger className="w-full sm:w-80">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sheets.map((s, i) => (
                    <SelectItem key={s.sheet} value={String(i)}>
                      {s.sheet}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Вопросы */}
          <section className="flex flex-col gap-2" aria-label={tr('Вопросы по файлу')}>
            <h3 className="text-sm font-semibold">
              {openQuestions > 0 ? tr('Нужно ответить: {{n}}', { n: openQuestions }) : tr('Всё понятно — можно проверять')}
            </h3>

            {scopes.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {tr('В структуре проекта не нашлось этажей {{floors}}. Их можно создать в разделе «Структура» и выбрать файл снова — или указать место для каждого этажа ниже.', { floors: floorsText })}
              </p>
            )}

            {scopes.length > 1 && (
              <Question answered={!!scope}>
                <p>{tr('Этажи {{floors}} есть в нескольких корпусах или секциях. К какому относится файл?', { floors: floorsText })}</p>
                <Choice
                  value={scope ? (scope.parentId ?? NONE) : null}
                  options={scopes.map((s) => [s.parentId ?? NONE, tr('{{place}} — найдено этажей {{n}} из {{total}}', { place: placeName(s.parentId), n: s.count, total: sheet.floors.length })])}
                  onChange={(v) => setScopeChoice(v === NONE ? null : v)}
                />
              </Question>
            )}

            {scope && missingFloors.filter((f) => !floorAnswers[f]).length > 1 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => setFloorAnswers((a) => ({ ...a, ...Object.fromEntries(missingFloors.filter((f) => !a[f]).map((f) => [f, SKIP])) }))}
              >
                {tr('Не загружать этажи, которых нет в структуре: {{list}}', { list: missingFloors.filter((f) => !floorAnswers[f]).join(', ') })}
              </Button>
            )}

            {scope &&
              missingFloors.map((f) => (
                <Question key={f} answered={!!floorAnswers[f]}>
                  <p>{tr('Этажа {{n}} нет в структуре проекта. Куда положить его работы?', { n: f })}</p>
                  <Select value={floorAnswers[f] ?? ''} onValueChange={(v) => setFloorAnswers((a) => ({ ...a, [f]: v }))}>
                    <SelectTrigger className="w-full sm:w-80" aria-label={tr('Место для этажа {{n}}', { n: f })}>
                      <SelectValue placeholder={tr('Выберите место')} />
                    </SelectTrigger>
                    <SelectContent className="max-h-80">
                      <SelectItem value={SKIP}>{tr('Не загружать этот этаж')}</SelectItem>
                      {placeNodes.map((n) => (
                        <SelectItem key={n.id} value={n.id}>
                          <span style={{ paddingLeft: n.depth * 12 }}>
                            <span className="ident text-muted-foreground">{n.code}</span> {n.name}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Question>
              ))}

            {askRows.map((i) => (
              <Question key={i.row} answered={!!rowScope[i.row]}>
                <p>
                  {tr('«{{name}}» (строка {{row}}): в файле {{per}} {{unit}} на этаж, но всего {{total}} {{unit}} — это не {{per}} × {{n}} этажей. Как загрузить?', {
                    name: i.name,
                    row: i.row,
                    per: formatQty(i.perFloor ?? 0),
                    total: formatQty(i.total ?? 0),
                    unit: i.unit,
                    n: sheet.floors.length,
                  })}
                </p>
                <Choice
                  value={rowScope[i.row]}
                  options={[
                    ['floors', tr('По {{per}} {{unit}} на каждый этаж', { per: formatQty(i.perFloor ?? 0), unit: i.unit })],
                    ['building', tr('Одной позицией на всё здание: {{total}} {{unit}}', { total: formatQty(i.total ?? 0), unit: i.unit })],
                    ['skip', tr('Не загружать')],
                  ]}
                  onChange={(v) => setRowScope((m) => ({ ...m, [i.row]: v }))}
                />
              </Question>
            ))}

            {over.length > 0 && ex && (
              <Question answered={!!overPlan}>
                <p>
                  {tr('У {{n}} позиций факт больше плана, например «{{name}}» на этаже {{floor}}: сделано {{done}} из {{plan}} {{unit}}.', {
                    n: over.length,
                    name: ex.name,
                    floor: ex.floor ?? '—',
                    done: formatQty(ex.done ?? 0),
                    plan: formatQty(ex.plan),
                    unit: ex.unit,
                  })}
                </p>
                <Choice
                  value={overPlan}
                  options={[
                    ['keep', tr('Оставить как в файле (больше 100 %)')],
                    ['raise', tr('Поднять план до факта')],
                  ]}
                  onChange={setOverPlan}
                />
              </Question>
            )}

            {needsBuilding && (
              <Question answered={!!buildingLocation}>
                <p>{tr('Часть работ в файле — на всё здание сразу (например, земляные работы). Куда их положить?')}</p>
                <LocationPicker projectId={projectId} value={buildingLocation} onChange={(v) => setBuildingChoice(v)} placeholder={tr('Выберите корпус')} />
              </Question>
            )}

            {report && report.fact_lower > 0 && lowerEx && (
              <Question answered={!!lowerFact}>
                <p>
                  {tr('По {{n}} позициям в файле факта меньше, чем уже внесено в систему, например «{{name}}» ({{place}}): в системе {{current}}, в файле {{file}}.', {
                    n: report.fact_lower,
                    name: lowerEx.name,
                    place: lowerEx.location,
                    current: formatQty(Number(lowerEx.current)),
                    file: formatQty(Number(lowerEx.file)),
                  })}
                </p>
                <Choice
                  value={lowerFact}
                  options={[
                    ['keep', tr('Оставить как в системе')],
                    ['correct', tr('Исправить по файлу')],
                  ]}
                  onChange={(v) => {
                    setLowerFact(v)
                    setChecked(null)
                  }}
                />
              </Question>
            )}
          </section>

          {/* Настройки: уже заполнены, можно поменять */}
          <section className="grid gap-4 rounded-lg border p-3 sm:grid-cols-2" aria-label={tr('Настройки загрузки')}>
            <div className="flex flex-col gap-2">
              <Label htmlFor="fi-date">{tr('Факт по состоянию на')}</Label>
              <DatePicker id="fi-date" value={factDate} onChange={(v) => setFactDate(v || todayIso())} clearable={false} max={todayIso()} />
              <span className="text-xs text-muted-foreground">{tr('Дата взята из названия файла. Прирост факта запишется этой датой.')}</span>
            </div>
            {sheet.nameLabels[1] && (
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">{tr('Названия работ')}</span>
                <Choice
                  value={nameMode}
                  options={[
                    ['main', sheet.nameLabels[0]],
                    ['alt', sheet.nameLabels[1]],
                    ['both', tr('Оба')],
                  ]}
                  onChange={setNameMode}
                />
              </div>
            )}
            <div className="flex flex-col gap-2">
              <Label>{tr('Подрядчик (необязательно)')}</Label>
              <Select value={contractor} onValueChange={setContractor}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-80">
                  <SelectItem value={NONE}>{tr('Не указывать')}</SelectItem>
                  {orgs.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {sheet.sections.length > 0 && disciplines.length > 0 && (
              <div className="flex flex-col gap-2 sm:col-span-2">
                <span className="text-sm font-medium">{tr('Направление для каждого раздела (необязательно)')}</span>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {sheet.sections.map((s) => (
                    <li key={s.key} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm" title={s.name}>
                        {nameMode === 'alt' ? s.nameAlt : s.name}
                      </span>
                      <Select value={sectionDiscipline[s.key] ?? NONE} onValueChange={(v) => setSectionDiscipline((m) => ({ ...m, [s.key]: v === NONE ? null : v }))}>
                        <SelectTrigger size="sm" className="w-40" aria-label={tr('Направление раздела {{name}}', { name: s.name })}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="max-h-80">
                          <SelectItem value={NONE}>{tr('Без направления')}</SelectItem>
                          {disciplines.map((d) => (
                            <SelectItem key={d.id} value={d.id}>
                              <span style={{ paddingLeft: d.depth * 12 }}>
                                <span className="ident text-muted-foreground">{d.code}</span> {d.name}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {sheet.skipped.length > 0 && (
            <details className="text-sm text-muted-foreground">
              <summary className="cursor-pointer">{tr('Не загрузятся строки без названия, единицы или объёма: {{n}}', { n: sheet.skipped.length })}</summary>
              <ul className="mt-1 list-disc pl-5">
                {sheet.skipped.map((s) => (
                  <li key={s.row}>
                    {tr('Строка')} {s.row}: {s.name || '—'} — {reasons[s.reason]}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {report && (
            <section className="flex flex-col gap-1 rounded-lg border bg-card p-3 text-sm" aria-live="polite">
              {report.errors.length > 0 ? (
                <>
                  <p className="flex items-center gap-2 font-medium text-destructive">
                    <AlertTriangle className="size-4" aria-hidden />
                    {tr('Ошибок: {{n}}. Загрузка идёт «всё или ничего».', { n: report.errors.length })}
                  </p>
                  <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-destructive">
                    {report.errors.slice(0, 30).map((e) => (
                      <li key={`${e.row}-${e.message}`}>{e.message}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <>
                  <p className="font-medium">{tr('Проверка прошла. Что произойдёт:')}</p>
                  <ul className="list-disc pl-5">
                    {report.created > 0 && <li>{tr('новых позиций плана: {{n}}', { n: report.created })}</li>}
                    {report.updated > 0 && <li>{tr('изменится план или название у позиций: {{n}}', { n: report.updated })}</li>}
                    {report.unchanged > 0 && <li>{tr('без изменений: {{n}}', { n: report.unchanged })}</li>}
                    <li>{tr('факт добавится по позициям: {{n}}', { n: report.fact_added })}</li>
                    {report.fact_lowered > 0 && <li>{tr('факт уменьшится по файлу у позиций: {{n}}', { n: report.fact_lowered })}</li>}
                  </ul>
                  {report.pending_approval && <p className="text-muted-foreground">{tr('Факт будет ждать подтверждения ПТО: в проекте включено подтверждение факта.')}</p>}
                </>
              )}
            </section>
          )}
        </div>

        <DialogFooter className="items-center gap-2">
          {openQuestions > 0 && <span className="mr-auto text-sm text-muted-foreground">{tr('Ответьте на вопросы выше')}</span>}
          <Button variant="ghost" onClick={onClose} disabled={run.isPending}>
            {tr('Отмена')}
          </Button>
          {!report || report.errors.length > 0 || needsLower ? (
            <Button variant={report ? 'outline' : 'default'} disabled={unanswered > 0 || rows.length === 0 || check.isPending} onClick={() => check.mutate()}>
              {check.isPending ? tr('Проверяем…') : tr('Проверить')}
            </Button>
          ) : (
            <Button disabled={run.isPending} onClick={() => run.mutate()}>
              {run.isPending ? tr('Загружаем…') : tr('Загрузить')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
