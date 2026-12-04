// Расчёты для обзора объёмов, PDF-отчёта и выгрузки в Excel: одни и те же цифры во всех трёх местах.
// Процент раздела, этажа и всего проекта — среднее выполнение позиций (каждая не больше 100 %),
// поэтому м² и штуки не складываются. Внутри одного вида работ (одна единица) считается по объёму.
import { tr } from '@/lib/tr'
import { orderKey, type LocationRow } from '@/features/locations/api'
import { formatQty, groupKeyOf, NO_SECTION, type WorkItemRow } from '@/features/volumes/api'

export interface ProgressEntry {
  work_item_id: string
  entry_date: string
  qty: number
}

export interface Group {
  key: string
  label: string
  /** средний процент 0…100 */
  pct: number
  n: number
  done: number
  started: number
}

export interface FloorGroup extends Group {
  /** короткая подпись; при нескольких корпусах — с кодом корпуса */
  short: string
  /** короткая подпись без кода корпуса — для мест, где этажи уже сгруппированы по корпусу */
  local: string
  parent: string
  /** путь места для фильтра списка */
  path: string
  sort: number
  /** работы «на всё здание», а не этаж */
  whole: boolean
}

export interface WorkGroup {
  key: string
  section: string
  name: string
  unit: string
  plan: number
  doneQty: number
  /** процент по объёму (0…100, может быть больше 100 при перевыполнении — показываем как есть) */
  pct: number
  places: number
  placesDone: number
  placesStarted: number
}

export interface HistoryPoint {
  date: string
  pct: number
}

export interface AttentionDetail {
  title: string
  sub?: string
  filter?: { loc?: string; section?: string }
}

export interface Attention {
  level: 'good' | 'warning' | 'serious' | 'critical'
  text: string
  filter?: { loc?: string; section?: string }
  /** из чего складывается пункт — раскрывающийся список на экране, строки в PDF и лист «Проверить» в Excel */
  details?: AttentionDetail[]
}

/** Позиция, где сделано больше плана. */
export interface OverPlanItem {
  id: string
  sectionKey: string
  section: string
  name: string
  unit: string
  floorKey: string
  path: string
  plan: number
  done: number
}

export interface VolumeStats {
  total: number
  done: number
  started: number
  notStarted: number
  overall: number
  sections: Group[]
  floors: FloorGroup[]
  cells: Map<string, { pct: number; n: number }>
  works: WorkGroup[]
  overPlan: number
  overPlanItems: OverPlanItem[]
  floorsDone: number
  floorsStarted: number
  floorsNotStarted: number
  /** позиция → ключ этажа (как в floors) */
  floorOf: Map<string, string>
}

export const pctOf = (i: Pick<WorkItemRow, 'planned_qty' | 'done_qty'>) =>
  i.planned_qty > 0 ? Math.min(1, i.done_qty / i.planned_qty) : i.done_qty > 0 ? 1 : 0

const EPS = 1e-9

export function computeStats(items: WorkItemRow[], locations: LocationRow[], disciplineName: (id: string | null) => string | null): VolumeStats {
  const byPath = new Map(locations.map((l) => [l.path, l]))
  const active = items.filter((i) => i.status === 'active')

  type Acc = { key: string; label: string; sum: number; n: number; done: number; started: number }
  const acc = (m: Map<string, Acc>, key: string, label: string, p: number, started: boolean) => {
    const g = m.get(key) ?? { key, label, sum: 0, n: 0, done: 0, started: 0 }
    g.sum += p
    g.n += 1
    if (p >= 1 - EPS) g.done += 1
    else if (started) g.started += 1
    m.set(key, g)
    return g
  }
  const fin = (g: Acc): Group => ({ key: g.key, label: g.label, pct: g.n ? (g.sum / g.n) * 100 : 0, n: g.n, done: g.done, started: g.started })

  const sections = new Map<string, Acc>()
  const floors = new Map<string, Acc & { short: string; parent: string; path: string; sort: number; whole: boolean }>()
  const cells = new Map<string, Acc>()
  const works = new Map<string, WorkGroup>()
  const floorOf = new Map<string, string>()
  let sum = 0
  let done = 0
  let started = 0
  const overPlanItems: OverPlanItem[] = []

  for (const i of active) {
    const p = pctOf(i)
    const isStarted = i.done_qty > 0
    sum += p
    if (p >= 1 - EPS) done += 1
    else if (isStarted) started += 1
    const sKey = groupKeyOf(i, disciplineName)
    const sLabel = sKey === NO_SECTION ? tr('Без раздела') : sKey
    acc(sections, sKey, sLabel, p, isStarted)

    // этаж позиции: ближайший предок вида «этаж»; работы выше этажа — «целиком»
    const parts = i.location_path.split('.')
    let floor: LocationRow | undefined
    for (let k = parts.length; k > 0 && !floor; k--) {
      const l = byPath.get(parts.slice(0, k).join('.'))
      if (l?.kind === 'floor') floor = l
    }
    const place = floor ?? byPath.get(i.location_path)
    const fKey = floor ? floor.path : `~${i.location_path}`
    let f = floors.get(fKey)
    if (!f) {
      const label = floor ? floor.name : tr('{{place}} целиком', { place: place?.name ?? i.location_path })
      f = {
        key: fKey,
        label,
        short: floor ? floor.name.replace(/^(Этаж|Floor|Level|სართული)\s*/i, '') : label,
        parent: floor ? floor.path.split('.').slice(0, -1).join('.') : '~',
        path: floor ? floor.path : i.location_path,
        sort: floor ? orderKey(floor) : 1e9,
        whole: !floor,
        sum: 0,
        n: 0,
        done: 0,
        started: 0,
      }
      floors.set(fKey, f)
    }
    acc(floors, fKey, f.label, p, isStarted)
    floorOf.set(i.id, fKey)
    if (i.done_qty > i.planned_qty + EPS && i.planned_qty > 0)
      overPlanItems.push({ id: i.id, sectionKey: sKey, section: sLabel, name: i.name, unit: i.unit, floorKey: fKey, path: i.location_path, plan: i.planned_qty, done: i.done_qty })
    acc(cells, `${sKey}|${fKey}`, '', p, isStarted)

    // вид работ: одна и та же работа на разных этажах (по названию и единице)
    const wKey = `${sKey}|${i.name.toLowerCase()}|${i.unit}`
    const w = works.get(wKey) ?? { key: wKey, section: sLabel, name: i.name, unit: i.unit, plan: 0, doneQty: 0, pct: 0, places: 0, placesDone: 0, placesStarted: 0 }
    w.plan += i.planned_qty
    w.doneQty += i.done_qty
    w.places += 1
    if (p >= 1 - EPS) w.placesDone += 1
    else if (isStarted) w.placesStarted += 1
    works.set(wKey, w)
  }

  // этажи по корпусам/секциям, внутри — снизу вверх; «целиком» — в конце
  const floorList: FloorGroup[] = [...floors.values()]
    .map((f) => ({ ...fin(f), short: f.short, local: f.short, parent: f.parent, path: f.path, sort: f.sort, whole: f.whole, label: f.label }))
    .sort((a, b) =>
      a.parent === b.parent ? a.sort - b.sort : a.parent === '~' ? 1 : b.parent === '~' ? -1 : a.parent.localeCompare(b.parent, undefined, { numeric: true }),
    )
  // несколько корпусов — ко всем этажам добавляем код корпуса или секции, чтобы подписи были одного вида
  if (new Set(floorList.filter((f) => !f.whole).map((f) => f.parent)).size > 1) {
    for (const f of floorList) {
      if (f.whole) continue
      f.label = `${f.parent} · ${f.label}`
      f.short = `${f.parent} ${f.short}`
    }
  }
  const realFloors = floorList.filter((f) => !f.whole)

  return {
    total: active.length,
    done,
    started,
    notStarted: active.length - done - started,
    overall: active.length ? (sum / active.length) * 100 : 0,
    sections: [...sections.values()].map(fin),
    floors: floorList,
    cells: new Map([...cells.entries()].map(([k, g]) => [k, { pct: g.n ? (g.sum / g.n) * 100 : 0, n: g.n }])),
    works: [...works.values()].map((w) => ({ ...w, pct: w.plan > 0 ? (w.doneQty / w.plan) * 100 : w.doneQty > 0 ? 100 : 0 })),
    overPlan: overPlanItems.length,
    overPlanItems,
    floorsDone: realFloors.filter((f) => f.done === f.n).length,
    floorsStarted: realFloors.filter((f) => f.done < f.n && (f.done > 0 || f.started > 0)).length,
    floorsNotStarted: realFloors.filter((f) => f.done === 0 && f.started === 0).length,
    floorOf,
  }
}

/**
 * Динамика общего процента по датам факта: на каждую дату — среднее выполнение всех текущих позиций
 * с учётом факта, внесённого по эту дату включительно.
 */
export function computeHistory(items: WorkItemRow[], entries: ProgressEntry[]): HistoryPoint[] {
  const active = new Map(items.filter((i) => i.status === 'active').map((i) => [i.id, i]))
  const n = active.size
  if (n === 0) return []
  const sorted = entries.filter((e) => active.has(e.work_item_id)).sort((a, b) => a.entry_date.localeCompare(b.entry_date))
  const cum = new Map<string, number>()
  let sum = 0
  const points: HistoryPoint[] = []
  for (let k = 0; k < sorted.length; k++) {
    const e = sorted[k]
    const it = active.get(e.work_item_id)!
    const before = cum.get(e.work_item_id) ?? 0
    const after = before + Number(e.qty)
    cum.set(e.work_item_id, after)
    sum += pctOf({ planned_qty: it.planned_qty, done_qty: after }) - pctOf({ planned_qty: it.planned_qty, done_qty: before })
    if (k === sorted.length - 1 || sorted[k + 1].entry_date !== e.entry_date) points.push({ date: e.entry_date, pct: (sum / n) * 100 })
  }
  return points
}

const fmtPct = (v: number) => `${Math.round(v)}%`

/** Что требует внимания — словами, по важности. */
export function computeAttention(s: VolumeStats, lastFact: string | null, today = new Date()): Attention[] {
  const out: Attention[] = []
  if (s.total === 0) return out

  if (lastFact) {
    const days = Math.floor((today.getTime() - Date.parse(`${lastFact}T00:00:00`)) / 86_400_000)
    if (days > 45) out.push({ level: 'serious', text: tr('Факт не обновлялся {{days}} дн. (последний — {{date}}). Загрузите свежую сводку или проведите обход.', { days, date: fmtDate(lastFact) }) })
  } else out.push({ level: 'warning', text: tr('Факта ещё нет: по плану ничего не отмечено как выполненное.') })

  const ns = s.sections.filter((g) => g.pct < 0.5)
  if (ns.length > 0 && ns.length < s.sections.length)
    out.push({
      level: 'warning',
      text: tr('Не начаты разделы: {{list}}.', { list: ns.map((g) => g.label).join(', ') }),
      filter: ns.length === 1 ? { section: ns[0].key } : undefined,
      details: ns.map((g) => ({
        title: g.label,
        sub: tr('позиций в плане: {{n}}, факта нет ни по одной — проверьте, начаты ли работы и заполнил ли их подрядчик', { n: g.n }),
        filter: { section: g.key },
      })),
    })

  const floors = s.floors.filter((f) => !f.whole)
  if (floors.length >= 3) {
    const lag = floors.filter((f) => f.pct < s.overall - 10).sort((a, b) => a.pct - b.pct)
    if (lag.length > 0)
      out.push({
        level: 'warning',
        text: tr('Отстают этажи: {{list}} — заметно ниже среднего ({{avg}}).', { list: lag.slice(0, 6).map((f) => `${f.short} (${fmtPct(f.pct)})`).join(', ') + (lag.length > 6 ? '…' : ''), avg: fmtPct(s.overall) }),
        filter: lag.length === 1 ? { loc: lag[0].path } : undefined,
        details: lag.map((f) => ({
          title: f.label,
          sub: tr('выполнено {{pct}}: готово позиций {{done}} из {{n}}, в работе {{started}}', { pct: fmtPct(f.pct), done: f.done, n: f.n, started: f.started }),
          filter: { loc: f.path },
        })),
      })
  }

  if (s.overPlan > 0)
    out.push({
      level: 'warning',
      text: tr('У {{n}} позиций сделано больше плана — проверьте, верен ли план.', { n: s.overPlan }),
      details: overPlanDetails(s),
    })

  const best = [...s.sections].filter((g) => g.pct >= 0.5).sort((a, b) => b.pct - a.pct)[0]
  if (best) out.push({ level: 'good', text: tr('Лучше всего идёт раздел «{{name}}» — {{pct}}.', { name: best.label, pct: fmtPct(best.pct) }), filter: { section: best.key } })
  if (s.floorsDone > 0) out.push({ level: 'good', text: tr('Полностью готовы этажи: {{n}}.', { n: s.floorsDone }) })
  return out
}

/** Подписи этажей подряд сжимаются в диапазон: «3–13, 21». */
export function floorRange(s: VolumeStats, keys: string[]): string {
  const order = new Map(s.floors.map((f, i) => [f.key, i]))
  const idx = [...new Set(keys)].map((k) => order.get(k) ?? -1).filter((i) => i >= 0).sort((a, b) => a - b)
  const parts: string[] = []
  for (let k = 0; k < idx.length; k++) {
    let j = k
    while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1 && s.floors[idx[j + 1]].parent === s.floors[idx[k]].parent) j++
    const a = s.floors[idx[k]]
    const b = s.floors[idx[j]]
    parts.push(j === k ? a.short : j === k + 1 ? `${a.short}, ${b.short}` : `${a.short}–${b.local}`)
    k = j
  }
  return parts.join(', ')
}


const overPct = (plan: number, done: number) => {
  const v = ((done - plan) / plan) * 100
  return v < 1 ? v.toFixed(1).replace('.', ',') : String(Math.round(v))
}

/** «Сделано больше плана» по работам: одна работа с одним планом на этаж — одной строкой, факт по этажам — через запятую. */
export function overPlanDetails(s: VolumeStats): AttentionDetail[] {
  const groups = new Map<string, { it: OverPlanItem; items: OverPlanItem[] }>()
  for (const it of s.overPlanItems) {
    const k = `${it.sectionKey}|${it.name.toLowerCase()}|${it.unit}|${it.plan}`
    const g = groups.get(k) ?? { it, items: [] }
    g.items.push(it)
    groups.set(k, g)
  }
  const overOf = (it: OverPlanItem) => (it.done - it.plan) / it.plan
  return [...groups.values()]
    .sort((a, b) => b.items.length - a.items.length || Math.max(...b.items.map(overOf)) - Math.max(...a.items.map(overOf)))
    .map(({ it, items }) => {
      const floors = items.map((i) => i.floorKey)
      const whole = floors.every((f) => f.startsWith('~'))
      const where = whole ? tr('на всё здание') : floors.length === 1 ? tr('этаж {{f}}', { f: floorRange(s, floors) }) : tr('этажи {{f}}', { f: floorRange(s, floors) })
      // одинаковый факт — одно число; разный — по этажам
      const byDone = new Map<number, string[]>()
      for (const i of items) byDone.set(i.done, [...(byDone.get(i.done) ?? []), i.floorKey])
      const maxOver = Math.max(...items.map(overOf))
      const sub =
        byDone.size === 1
          ? tr('{{where}}: план {{plan}} {{unit}}, сделано {{done}} {{unit}} (+{{over}} %)', {
              where,
              plan: formatQty(it.plan),
              done: formatQty(it.done),
              unit: it.unit,
              over: overPct(it.plan, it.done),
            })
          : tr('{{where}}: план {{plan}} {{unit}} на этаж, сделано {{list}} (до +{{over}} %)', {
              where,
              plan: formatQty(it.plan),
              unit: it.unit,
              list: [...byDone.entries()]
                .sort((a, b) => a[0] - b[0])
                .map(([done, keys]) => `${formatQty(done)} (${floorRange(s, keys)})`)
                .join(', '),
              over: overPct(it.plan, it.plan * (1 + maxOver)),
            })
      return { title: `${it.name} · ${it.section}`, sub, filter: floors.length === 1 ? { loc: it.path, section: it.sectionKey } : { section: it.sectionKey } }
    })
}

export function fmtDate(iso: string): string {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
}

/** Итог одной фразой — первая строка обзора и отчёта. */
export function headline(s: VolumeStats, asOf: string | null): string {
  const base = tr('Выполнено {{pct}} плана: из {{total}} позиций готовы {{done}}, в работе {{started}}, не начаты {{none}}.', {
    pct: fmtPct(s.overall),
    total: s.total,
    done: s.done,
    started: s.started,
    none: s.notStarted,
  })
  return asOf ? `${tr('На {{date}}', { date: fmtDate(asOf) })} — ${base.charAt(0).toLowerCase()}${base.slice(1)}` : base
}
