// Сводка подрядчика «работы × этажи» (Excel): разбор листа, раскладка по этажам проекта, строки для import_floor_sheet.
// Лист узнаётся по строке с номерами этажей подряд (3, 4, 5 …) и колонкам «название работы» и «единица».
// Тексты заголовков здесь — для распознавания файла, их не переводим.
import type { LocationRow } from '@/features/locations/api'

export interface SheetIn {
  sheet: string
  data: unknown[][]
}

export interface FloorSheetSection {
  key: string
  code: string
  name: string
  nameAlt: string
}

/** Как понимать объём строки: по этажам, одной позицией на здание или спросить человека. */
export type ItemScope = 'floors' | 'building' | 'ask'

export interface FloorSheetItem {
  /** Номер строки в Excel (с 1) — для сообщений */
  row: number
  code: string
  sectionKey: string | null
  name: string
  nameAlt: string
  unit: string
  perFloor: number | null
  total: number | null
  /** Итог выполненного по всем этажам из файла (колонка перед этажами) */
  doneTotal: number | null
  /** Выполнено по этажам: номер этажа → накопленный объём (null — пусто) */
  done: Record<number, number | null>
  scope: ItemScope
}

export interface FloorSheet {
  sheet: string
  floors: number[]
  sections: FloorSheetSection[]
  items: FloorSheetItem[]
  skipped: { row: number; name: string; reason: 'no_name' | 'no_unit' | 'no_qty' }[]
  /** Заголовки колонок названий: основной и второй язык (если есть) */
  nameLabels: [string, string | null]
}

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim())

export function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = text(v).replace(/[\s ]/g, '').replace(',', '.')
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null
  return Number(s)
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(Math.abs(b) * 0.01, 0.01)

/** Самая длинная цепочка целых чисел подряд (+1) в строке — номера этажей. */
function floorRun(row: unknown[]): { start: number; floors: number[] } | null {
  let best: { start: number; floors: number[] } | null = null
  for (let c = 0; c < row.length; c++) {
    const first = num(row[c])
    if (first === null || !Number.isInteger(first) || first < -10 || first > 200) continue
    const floors = [first]
    while (c + floors.length < row.length && num(row[c + floors.length]) === first + floors.length) floors.push(first + floors.length)
    if (floors.length >= 3 && (!best || floors.length > best.floors.length)) best = { start: c, floors }
  }
  return best
}

const isGeorgian = (s: string) => /[Ⴀ-ჿ]/.test(s)

function parseSheet(sheet: SheetIn): FloorSheet | null {
  const rows = sheet.data
  const top = Math.min(rows.length, 15)

  let headerRow = -1
  let run: { start: number; floors: number[] } | null = null
  for (let r = 0; r < top; r++) {
    const found = floorRun(rows[r] ?? [])
    if (found && (!run || found.floors.length > run.floors.length)) {
      run = found
      headerRow = r
    }
  }
  if (!run) return null

  // колонки по подписям в шапке (несколько строк вокруг строки этажей)
  let nameCol = -1
  let altCol = -1
  let unitCol = -1
  let perFloorCol = -1
  let totalCol = -1
  let labelRow = headerRow
  for (let r = 0; r < Math.min(rows.length, headerRow + 4); r++) {
    const row = rows[r] ?? []
    for (let c = 0; c < Math.min(row.length, run.start); c++) {
      const t = text(row[c]).toLowerCase()
      if (!t) continue
      if (unitCol < 0 && /^(unit|units|uom|ед\.?(\s*изм\.?)?|единица.*|ერთეული)$/.test(t)) {
        unitCol = c
        labelRow = Math.max(labelRow, r)
      } else if (perFloorCol < 0 && /per\s*floor|на\s*(1\s*)?этаж|სართულზე/.test(t)) perFloorCol = c
      else if (totalCol < 0 && /total\s*q|total\s*quant|всего|итого|სულ/.test(t)) totalCol = c
      else if (nameCol < 0 && /list\s*of\s*works|^works?$|description|наименование|работ|სამუშაო/.test(t)) {
        nameCol = c
        labelRow = Math.max(labelRow, r)
        const next = text(row[c + 1])
        if (next && c + 1 !== unitCol && !/unit|ед/i.test(next)) altCol = c + 1
      }
    }
  }
  if (nameCol < 0 || unitCol < 0) return null
  const codeCol = nameCol > 0 ? nameCol - 1 : -1
  const doneTotalCol = run.start > 0 && text(rows[headerRow]?.[run.start - 1]) && num(rows[headerRow]?.[run.start - 1]) === null ? run.start - 1 : -1

  const nameLabels: [string, string | null] = [text(rows[labelRow]?.[nameCol]) || 'Name', altCol >= 0 ? text(rows[labelRow]?.[altCol]) || null : null]
  // если основная колонка на грузинском, а вторая — нет, меняем местами: первой показываем латиницу
  const sections: FloorSheetSection[] = []
  const items: FloorSheetItem[] = []
  const skipped: FloorSheet['skipped'] = []
  let section: FloorSheetSection | null = null
  const n = run.floors.length

  for (let r = labelRow + 1; r < rows.length; r++) {
    const row = rows[r] ?? []
    const code = codeCol >= 0 ? text(row[codeCol]) : ''
    const name = text(row[nameCol])
    const nameAlt = altCol >= 0 ? text(row[altCol]) : ''
    const unit = text(row[unitCol])
    const perFloor = perFloorCol >= 0 ? num(row[perFloorCol]) : null
    const total = totalCol >= 0 ? num(row[totalCol]) : null
    const title = name || nameAlt

    // строка раздела: без единицы, код без цифр («OUTD», «SHELL & CORE»)
    if (!unit && title && (code ? !/\d/.test(code) : perFloor === null && total === null)) {
      section = { key: `${sections.length}`, code, name: name || nameAlt, nameAlt: nameAlt || name }
      sections.push(section)
      continue
    }
    if (!title) {
      if (perFloor !== null || total !== null) skipped.push({ row: r + 1, name: code, reason: 'no_name' })
      continue
    }
    if (!unit) {
      skipped.push({ row: r + 1, name: title, reason: 'no_unit' })
      continue
    }
    if (perFloor === null && total === null) {
      skipped.push({ row: r + 1, name: title, reason: 'no_qty' })
      continue
    }

    const done: Record<number, number | null> = {}
    run.floors.forEach((f, i) => {
      const v = num(row[run!.start + i])
      done[f] = v === null || v < 0 ? null : v
    })

    let scope: ItemScope
    if (perFloor !== null && total === null) scope = 'floors'
    else if (perFloor === null) scope = 'building'
    else if (near(total!, perFloor * n)) scope = 'floors'
    else if (near(total!, perFloor)) scope = 'building'
    else scope = 'ask'

    items.push({
      row: r + 1,
      code,
      sectionKey: section?.key ?? null,
      name: name || nameAlt,
      nameAlt: nameAlt || name,
      unit,
      perFloor,
      total,
      doneTotal: doneTotalCol >= 0 ? num(row[doneTotalCol]) : null,
      done,
      scope,
    })
  }
  if (items.length === 0) return null

  // основной язык — латиница (английский), второй — грузинский, если в файле наоборот
  if (isGeorgian(nameLabels[0]) && nameLabels[1] && !isGeorgian(nameLabels[1])) {
    for (const it of items) [it.name, it.nameAlt] = [it.nameAlt, it.name]
    for (const s of sections) [s.name, s.nameAlt] = [s.nameAlt, s.name]
    nameLabels.reverse()
  }
  return { sheet: sheet.sheet, floors: run.floors, sections, items, skipped, nameLabels }
}

/** Листы книги, похожие на сводку «работы × этажи». */
export function detectFloorSheets(sheets: SheetIn[]): FloorSheet[] {
  return sheets.map(parseSheet).filter((s): s is FloorSheet => s !== null)
}

export async function readWorkbook(file: File): Promise<SheetIn[]> {
  const { default: readXlsxFile } = await import('read-excel-file/browser')
  const sheets = await readXlsxFile(file)
  return sheets.map((s) => ({ sheet: s.sheet, data: s.data as unknown[][] }))
}

// ---------------------------------------------------------------------------
// Дата сводки из имени файла: «…_1_August_2026», «01.08.2026», «1 августа 2026»
// ---------------------------------------------------------------------------
const MONTHS: [RegExp, number][] = [
  [/^(jan|янв|იანვ)/, 1], [/^(feb|фев|თებ)/, 2], [/^(mar|мар|მარ)/, 3], [/^(apr|апр|აპრ)/, 4],
  [/^(may|мая|май|მაი)/, 5], [/^(jun|июн|ივნ)/, 6], [/^(jul|июл|ივლ)/, 7], [/^(aug|авг|აგვ)/, 8],
  [/^(sep|сен|სექ)/, 9], [/^(oct|окт|ოქტ)/, 10], [/^(nov|ноя|ნოე)/, 11], [/^(dec|дек|დეკ)/, 12],
]
const iso = (y: number, m: number, d: number) =>
  m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null

export function dateFromFileName(name: string): string | null {
  const s = name.toLowerCase()
  const w = s.match(/(\d{1,2})[\s_.-]+([a-zа-яёა-ჿ]{3,})[\s_.-]+(20\d{2})/)
  if (w) {
    const m = MONTHS.find(([re]) => re.test(w[2]))?.[1]
    if (m) return iso(Number(w[3]), m, Number(w[1]))
  }
  const d = s.match(/(\d{1,2})[._-](\d{1,2})[._-](20\d{2})/)
  if (d) return iso(Number(d[3]), Number(d[2]), Number(d[1]))
  const y = s.match(/(20\d{2})[._-](\d{1,2})[._-](\d{1,2})/)
  if (y) return iso(Number(y[1]), Number(y[2]), Number(y[3]))
  return null
}

// ---------------------------------------------------------------------------
// Этажи проекта: номер этажа из файла → место в структуре
// ---------------------------------------------------------------------------
export function floorNumberOf(loc: Pick<LocationRow, 'kind' | 'code' | 'name'>): number | null {
  if (loc.kind !== 'floor') return null
  const c = loc.code.match(/^(F|L|Э|ET)0*(\d+)$/i)
  if (c) return Number(c[2])
  const b = loc.code.match(/^(B|П|-)0*(\d+)$/i)
  if (b) return -Number(b[2])
  const n = loc.name.match(/(?:этаж|floor|level|სართული)\s*(-?\d+)/i) ?? loc.name.match(/^(-?\d+)\s*(?:этаж|floor|სართული)/i)
  return n ? Number(n[1]) : null
}

/** Корпус или секция, в которой лежат этажи, и сколько этажей файла в ней нашлось. */
export interface FloorScope {
  parentId: string | null
  matches: Record<number, string>
  count: number
}

export function floorScopes(locations: LocationRow[], floors: number[]): FloorScope[] {
  const byParent = new Map<string | null, FloorScope>()
  const wanted = new Set(floors)
  for (const l of locations) {
    const f = floorNumberOf(l)
    if (f === null || !wanted.has(f)) continue
    const s = byParent.get(l.parent_id) ?? { parentId: l.parent_id, matches: {}, count: 0 }
    if (!(f in s.matches)) {
      s.matches[f] = l.id
      s.count++
    }
    byParent.set(l.parent_id, s)
  }
  return [...byParent.values()].sort((a, b) => b.count - a.count)
}

// ---------------------------------------------------------------------------
// Строки для сервера
// ---------------------------------------------------------------------------
export type NameMode = 'main' | 'alt' | 'both'

export interface FloorImportChoices {
  nameMode: NameMode
  /** номер этажа → id места или null (не загружать) */
  floorLocation: Record<number, string | null>
  /** куда класть работы «на всё здание» */
  buildingLocation: string | null
  /** ответы по неоднозначным строкам: номер строки Excel → решение */
  rowScope: Record<number, 'floors' | 'building' | 'skip'>
  /** раздел → направление проекта */
  sectionDiscipline: Record<string, string | null>
  overPlan: 'keep' | 'raise' | null
}

export interface FloorImportRow {
  location_id: string
  key: string | null
  section: string | null
  name: string
  unit: string
  plan: number
  done: number | null
  discipline_id: string | null
}

export interface BuiltRow extends FloorImportRow {
  /** для сообщений: строка Excel и этаж (null — всё здание) */
  sourceRow: number
  floor: number | null
}

const label = (main: string, alt: string, mode: NameMode) =>
  (mode === 'alt' ? alt || main : mode === 'both' && alt && alt !== main ? `${main} / ${alt}` : main).slice(0, 200)

const round4 = (v: number) => Math.round(v * 10000) / 10000

export function buildRows(sheet: FloorSheet, ch: FloorImportChoices): BuiltRow[] {
  const sections = new Map(sheet.sections.map((s) => [s.key, s]))
  const out: BuiltRow[] = []
  for (const it of sheet.items) {
    const scope = it.scope === 'ask' ? ch.rowScope[it.row] : it.scope
    if (!scope || scope === 'skip') continue
    const sec = it.sectionKey ? sections.get(it.sectionKey) : undefined
    const base = {
      key: it.code ? it.code.slice(0, 60) : null,
      section: sec ? label(sec.name, sec.nameAlt, ch.nameMode).slice(0, 120) : null,
      name: label(it.name, it.nameAlt, ch.nameMode),
      unit: it.unit.slice(0, 20),
      discipline_id: it.sectionKey ? (ch.sectionDiscipline[it.sectionKey] ?? null) : null,
      sourceRow: it.row,
    }
    if (scope === 'floors') {
      for (const f of sheet.floors) {
        const loc = ch.floorLocation[f]
        if (!loc) continue
        out.push({ ...base, location_id: loc, floor: f, plan: round4(it.perFloor ?? 0), done: round4(it.done[f] ?? 0) })
      }
    } else if (ch.buildingLocation) {
      const fromFloors = sheet.floors.reduce((s, f) => s + (it.done[f] ?? 0), 0)
      out.push({ ...base, location_id: ch.buildingLocation, floor: null, plan: round4(it.total ?? it.perFloor ?? 0), done: round4(it.doneTotal ?? fromFloors) })
    }
  }
  // одна и та же работа дважды на одном месте (одинаковый код) — складываем
  const merged = new Map<string, BuiltRow>()
  for (const r of out) {
    const k = `${r.location_id}|${r.key ?? r.name.toLowerCase()}`
    const prev = merged.get(k)
    if (prev) {
      prev.plan = round4(prev.plan + r.plan)
      prev.done = round4((prev.done ?? 0) + (r.done ?? 0))
    } else merged.set(k, { ...r })
  }
  const rows = [...merged.values()]
  if (ch.overPlan === 'raise') for (const r of rows) if (r.done !== null && r.done > r.plan) r.plan = r.done
  return rows
}

export function overPlanRows(rows: BuiltRow[]): BuiltRow[] {
  return rows.filter((r) => r.done !== null && r.done > r.plan + 1e-9)
}
