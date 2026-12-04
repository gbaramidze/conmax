// Выгрузка обзора объёмов в Excel по листам: сводка, разделы × этажи, виды работ, факт по этажам (как сводка подрядчика),
// все позиции и динамика. Цифры — те же, что на экране и в PDF (stats.ts).
import { tr } from '@/lib/tr'
import { toast } from 'sonner'
import { safeName, saveBlob } from '@/features/export/xlsx'
import type { LocationRow } from '@/features/locations/api'
import { groupKeyOf, NO_SECTION, type WorkItemRow } from '@/features/volumes/api'
import { heatStyle } from '@/features/volumes/colors'
import { fmtDate, headline, pctOf, type Attention, type HistoryPoint, type VolumeStats } from '@/features/volumes/stats'

type XCell = { value?: string | number; fontWeight?: 'bold'; backgroundColor?: string; textColor?: string; format?: string; wrap?: boolean } | null

const HEAD = '#f2f3f1'
const head = (value: string): XCell => ({ value, fontWeight: 'bold', backgroundColor: HEAD, wrap: true })
const bold = (value: string | number): XCell => ({ value, fontWeight: 'bold' })
const v = (value: string | number | null | undefined): XCell => (value === null || value === undefined || value === '' ? null : { value })
const num = (value: number): XCell => ({ value: Math.round(value * 10000) / 10000, format: '#,##0.##' })
const share = (p: number, fill = false): XCell => {
  const st = heatStyle(p)
  return { value: Math.round(p * 10) / 1000, format: '0%', ...(fill && st.background ? { backgroundColor: st.background, textColor: st.color } : {}) }
}

export async function downloadVolumesXlsx(input: {
  project: { code: string; name: string }
  stats: VolumeStats
  history: HistoryPoint[]
  attention: Attention[]
  asOf: string | null
  items: WorkItemRow[]
  locations: LocationRow[]
  disciplineName: (id: string | null) => string | null
}): Promise<void> {
  const { project, stats: s, history, attention, asOf, items, disciplineName } = input
  const today = new Date().toISOString().slice(0, 10)
  const active = items.filter((i) => i.status === 'active')
  const sectionLabel = (i: WorkItemRow) => {
    const k = groupKeyOf(i, disciplineName)
    return k === NO_SECTION ? tr('Без раздела') : k
  }

  // 1. Сводка
  const summary: XCell[][] = [
    [{ value: tr('Отчёт о выполнении работ'), fontWeight: 'bold' }],
    [v(`${project.name} · ${project.code}`)],
    [v(asOf ? tr('Факт на {{date}}', { date: fmtDate(asOf) }) : tr('Факта ещё нет')), v(tr('отчёт сформирован {{date}}', { date: fmtDate(today) }))],
    [v(headline(s, asOf))],
    [],
    [head(tr('Показатель')), head(tr('Значение'))],
    [v(tr('Выполнено в среднем')), share(s.overall)],
    [v(tr('Позиций плана')), v(s.total)],
    [v(tr('Готово')), v(s.done)],
    [v(tr('В работе')), v(s.started)],
    [v(tr('Не начато')), v(s.notStarted)],
    [v(tr('Этажей готово полностью')), v(s.floorsDone)],
    [v(tr('Этажей в работе')), v(s.floorsStarted)],
    [v(tr('Этажей не начато')), v(s.floorsNotStarted)],
    [],
  ]
  if (attention.length > 0) {
    summary.push([head(tr('Что требует внимания'))])
    for (const a of attention) summary.push([v(a.text)])
    summary.push([])
  }
  summary.push([head(tr('Раздел')), head(tr('Позиций')), head(tr('Готово')), head(tr('В работе')), head(tr('Выполнено, %'))])
  for (const g of s.sections) summary.push([v(g.label), v(g.n), v(g.done), v(g.started), share(g.pct, true)])

  // 2. Разделы × этажи
  const matrix: XCell[][] = [[head(tr('Раздел')), ...s.floors.map((f) => head(f.whole ? f.label : f.short)), head(tr('Всего'))]]
  for (const sec of s.sections) {
    matrix.push([bold(sec.label), ...s.floors.map((f) => {
      const c = s.cells.get(`${sec.key}|${f.key}`)
      return c ? share(c.pct, true) : null
    }), share(sec.pct, true)])
  }
  matrix.push([bold(tr('Всего')), ...s.floors.map((f) => share(f.pct, true)), share(s.overall, true)])

  // 3. Виды работ
  const works: XCell[][] = [[head(tr('Раздел')), head(tr('Работа')), head(tr('Ед.')), head(tr('План')), head(tr('Сделано (объём)')), head(tr('Выполнено, %')), head(tr('Мест')), head(tr('Мест готово')), head(tr('Мест в работе'))]]
  for (const w of s.works) works.push([v(w.section), v(w.name), v(w.unit), num(w.plan), num(w.doneQty), share(w.pct, true), v(w.places), v(w.placesDone), v(w.placesStarted)])

  // 4. Факт по этажам — раскладка как в сводке подрядчика: работы в строках, этажи в столбцах
  const floorCols = s.floors
  const byWork = new Map<string, { section: string; name: string; unit: string; plan: number; done: Map<string, number> }>()
  for (const i of active) {
    const k = `${groupKeyOf(i, disciplineName)}|${i.name.toLowerCase()}|${i.unit}`
    const w = byWork.get(k) ?? { section: sectionLabel(i), name: i.name, unit: i.unit, plan: 0, done: new Map<string, number>() }
    w.plan += i.planned_qty
    const f = s.floorOf.get(i.id)
    if (f) w.done.set(f, (w.done.get(f) ?? 0) + i.done_qty)
    byWork.set(k, w)
  }
  const perFloor: XCell[][] = [[head(tr('Раздел')), head(tr('Работа')), head(tr('Ед.')), head(tr('План всего')), head(tr('Сделано всего')), ...floorCols.map((f) => head(f.whole ? f.label : f.short))]]
  for (const w of byWork.values()) {
    const total = [...w.done.values()].reduce((a, b) => a + b, 0)
    perFloor.push([v(w.section), v(w.name), v(w.unit), num(w.plan), num(total), ...floorCols.map((f) => (w.done.has(f.key) ? num(w.done.get(f.key)!) : null))])
  }

  // 5. Все позиции
  const floorLabel = new Map(s.floors.map((f) => [f.key, f.label]))
  const all: XCell[][] = [[head(tr('Место')), head(tr('Этаж')), head(tr('Раздел')), head(tr('Работа')), head(tr('Ед.')), head(tr('План')), head(tr('Сделано (объём)')), head(tr('Выполнено, %'))]]
  for (const i of active) all.push([v(i.location_path), v(floorLabel.get(s.floorOf.get(i.id) ?? '') ?? ''), v(sectionLabel(i)), v(i.name), v(i.unit), num(i.planned_qty), num(i.done_qty), share(pctOf(i) * 100)])

  // Проверить: пункты «внимания» с подробностями и все позиции, где сделано больше плана
  const LEVEL_LABEL: Record<Attention['level'], string> = { good: tr('Хорошо'), warning: tr('Внимание'), serious: tr('Важно'), critical: tr('Срочно') }
  const check: XCell[][] = [[{ value: tr('Что проверить'), fontWeight: 'bold' }], [v(tr('Пункты из блока «Что требует внимания» с подробностями. Каждая позиция, где сделано больше плана, — на листе «Сверх плана».'))], []]
  for (const a of attention) {
    check.push([bold(LEVEL_LABEL[a.level]), { value: a.text, fontWeight: 'bold', wrap: true }])
    for (const d of a.details ?? []) check.push([v(`   ${d.title}`), { value: d.sub ?? '', wrap: true }])
    check.push([])
  }
  const over: XCell[][] = []
  if (s.overPlanItems.length > 0) {
    over.push([head(tr('Раздел')), head(tr('Работа')), head(tr('Ед.')), head(tr('Этаж')), head(tr('Место')), head(tr('План')), head(tr('Сделано (объём)')), head(tr('Сверх плана')), head(tr('Сверх плана, %'))])
    const order = new Map(s.floors.map((f, i) => [f.key, i]))
    const rows = [...s.overPlanItems].sort((a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name) || (order.get(a.floorKey) ?? 0) - (order.get(b.floorKey) ?? 0))
    for (const it of rows)
      over.push([v(it.section), v(it.name), v(it.unit), v(floorLabel.get(it.floorKey) ?? ''), v(it.path), num(it.plan), num(it.done), num(it.done - it.plan), { value: Math.round(((it.done - it.plan) / it.plan) * 1000) / 1000, format: '0.0%' }])
  }

  // 6. Динамика
  const dyn: XCell[][] = [[head(tr('Дата факта')), head(tr('Выполнено, %'))], ...history.map((p) => [v(fmtDate(p.date)), share(p.pct)])]

  const sheets = [
    { sheet: tr('Сводка'), data: summary, widths: [46, 16, 12, 12, 14] },
    ...(attention.length > 0 ? [{ sheet: tr('Проверить'), data: check, widths: [48, 110] }] : []),
    ...(over.length > 0 ? [{ sheet: tr('Сверх плана'), data: over, widths: [24, 44, 8, 14, 16, 12, 12, 12, 12] }] : []),
    { sheet: tr('Разделы × этажи'), data: matrix, widths: [30, ...s.floors.map((f) => (f.whole ? 16 : 7)), 9] },
    { sheet: tr('Виды работ'), data: works, widths: [24, 44, 8, 12, 12, 11, 8, 11, 12] },
    { sheet: tr('Факт по этажам'), data: perFloor, widths: [24, 44, 8, 12, 12, ...floorCols.map((f) => (f.whole ? 14 : 8))] },
    { sheet: tr('Все позиции'), data: all, widths: [16, 12, 24, 44, 8, 12, 12, 11] },
    { sheet: tr('Динамика'), data: dyn, widths: [14, 12] },
  ]
  try {
    const { default: writeXlsxFile } = await import('write-excel-file/browser')
    const blob = await writeXlsxFile(
      sheets.map((sh) => ({ sheet: safeName(sh.sheet).slice(0, 31), data: sh.data, columns: sh.widths.map((width) => ({ width })), stickyRowsCount: sh.sheet === tr('Сводка') || sh.sheet === tr('Проверить') ? 0 : 1 })) as never,
    ).toBlob()
    saveBlob(blob, `${asOf ?? today} ${project.code} ${tr('Объёмы')}`)
    toast.success(tr('Отчёт выгружен в Excel'))
  } catch {
    toast.error(tr('Не удалось сформировать файл Excel. Попробуйте ещё раз.'))
  }
}
