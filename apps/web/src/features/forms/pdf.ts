import { FORM_STATUSES, type FormRecord } from '@/features/forms/api'
import { visibleFields } from '@/features/forms/answers'
import { PLACE_MODES, type FormField, type PlaceValue } from '@/features/forms/schema'
import { orderKey, type LocationRow } from '@/features/locations/api'
import { currentLocale } from '@/lib/i18n'
import { createPdfKit, rgb, type Rgb } from '@/lib/pdf-kit'
import { tr, trData } from '@/lib/tr'

// Вид бланка повторяет слайд «Site Instruction FORM» из презентации заказчика: альбомный A4, две колонки, сетка этажей.
const W = 841.89
const H = 595.28
const EDGE = 32
const CARD = { x: EDGE, top: 56, w: W - EDGE * 2, bottom: H - 40 }
const BAND = 30
const PAD = 18
const GAP = 14
const RIGHT_W = 288
const LEFT = { x: CARD.x + PAD, w: CARD.w - PAD * 2 - GAP - RIGHT_W }
const RIGHT = { x: LEFT.x + LEFT.w + GAP, w: RIGHT_W }
const TOP = CARD.top + BAND + 12
const BOTTOM = CARD.bottom - 12

const BRONZE = rgb(166, 124, 77)
const GOLD = rgb(214, 171, 121)
const DARK = rgb(47, 51, 55)
const BLUE = rgb(53, 86, 122)
const TEXT = rgb(38, 50, 65)
const LABEL = rgb(91, 101, 115)
const PAPER = rgb(244, 246, 248)
const BOX = rgb(243, 245, 247)
const CELL = rgb(229, 234, 238)
const EDGE_LINE = rgb(200, 207, 216)
const WHITE = rgb(255, 255, 255)

/** Эти блоки стоят в правой колонке, как в образце; остальные идут слева в порядке формы. */
const RIGHT_SIDE = new Set(['priority', 'due', 'discipline'])

/** Заглавные буквы — кроме грузинских: у них другой набор знаков, которого в шрифте нет. */
const caps = (s: string) => (/[\u10a0-\u10ff]/.test(s) ? s : s.toUpperCase())

interface Column {
  x: number
  w: number
  page: number
  y: number
}

interface FloorGrid {
  title: string
  cells: { label: string; on: boolean }[]
}

/** Этажи проекта по корпусам и какие из них выбраны. Помещение отмечает свой этаж. */
function floorGrids(place: PlaceValue | undefined, record: Pick<FormRecord, 'whole_project' | 'location_ids'>, rows: LocationRow[]): FloorGrid[] {
  if (!place || place.mode === 'area') return []
  const picked = rows.filter((r) => record.location_ids.includes(r.id)).map((r) => r.path)
  const byId = new Map(rows.map((r) => [r.id, r]))
  const groups = new Map<string | null, LocationRow[]>()
  for (const r of rows) if (r.kind === 'floor') groups.set(r.parent_id, [...(groups.get(r.parent_id) ?? []), r])
  const on = (f: LocationRow) => record.whole_project || picked.some((p) => p === f.path || p.startsWith(`${f.path}.`) || f.path.startsWith(`${p}.`))
  const grids = [...groups.entries()].map(([parent, floors]) => ({
    title: trData(byId.get(parent ?? '')?.name),
    cells: floors
      .sort((a, b) => orderKey(a) - orderKey(b))
      .map((f) => ({ label: /^F0*\d+$/.test(f.code) ? String(Number(f.code.slice(1))) : f.code, on: on(f) })),
  }))
  const touched = grids.filter((g) => g.cells.some((c) => c.on))
  // корпуса, которых форма не касается, на бланке не нужны
  return (touched.length ? touched : []).map((g) => ({ ...g, title: groups.size > 1 ? g.title : '' }))
}

/** Заполненная форма на A4. Можно распечатать и повесить на этаже. */
export async function buildFormPdf(input: {
  record: FormRecord
  projectName: string
  projectCode: string
  text: (f: FormField, v: unknown) => string
  recipients: string[]
  locations: LocationRow[]
}): Promise<Blob> {
  const { record: r } = input
  const { pdf, toRuns, widthOf, wrap, fit, color } = await createPdfKit()
  const pages: ReturnType<typeof pdf.addPage>[] = []
  let page!: ReturnType<typeof pdf.addPage>

  const text = (s: string, x: number, top: number, size: number, o: { bold?: boolean; color?: Rgb } = {}) => {
    let cx = x
    for (const run of toRuns(s, !!o.bold)) {
      page.drawText(run.text, { x: cx, y: H - top - size * 0.8, size, font: run.font, color: color(o.color ?? TEXT) })
      cx += run.font.widthOfTextAtSize(run.text, size)
    }
  }
  const rect = (x: number, top: number, w: number, h: number, fill: Rgb, border?: Rgb) =>
    page.drawRectangle({ x, y: H - top - h, width: w, height: h, color: color(fill), ...(border ? { borderColor: color(border), borderWidth: 0.6 } : {}) })
  const rule = (x: number, top: number, w: number, c: Rgb) => page.drawLine({ start: { x, y: H - top }, end: { x: x + w, y: H - top }, thickness: 0.7, color: color(c) })

  const name = trData(r.template_name)
  const status = FORM_STATUSES[r.status]
  const frame = () => {
    page = pdf.addPage([W, H])
    pages.push(page)
    rect(0, 0, W, H, PAPER)
    rect(0, 0, W, 8, BRONZE)
    const title = `${name}  ${r.key ?? ''}`.trim()
    const shownTitle = fit(title, 17, CARD.w * 0.55)
    text(shownTitle, CARD.x + CARD.w - widthOf(shownTitle, 17), 24, 17, { color: rgb(17, 24, 39) })
    text(fit(`${caps(input.projectName)}  /  PROJECT MANAGEMENT`, 8.5, CARD.w * 0.42, true), CARD.x, 29, 8.5, { bold: true, color: BRONZE })
    rect(CARD.x, CARD.top, CARD.w, CARD.bottom - CARD.top, WHITE, EDGE_LINE)
    rect(CARD.x, CARD.top, CARD.w, BAND, DARK)
    const st = caps(status)
    text(st, CARD.x + CARD.w - 14 - widthOf(st, 9, true), CARD.top + 10.5, 9, { bold: true, color: WHITE })
    text(fit(`PMP  /  PROJECT MANAGEMENT PLATFORM     •     ${caps(name)}`, 11, CARD.w - 60 - widthOf(st, 9, true), true), CARD.x + 14, CARD.top + 9.5, 11, { bold: true, color: GOLD })
  }
  frame()

  const left: Column = { ...LEFT, page: 0, y: TOP }
  const right: Column = { ...RIGHT, page: 0, y: TOP }
  const go = (c: Column) => {
    page = pages[c.page]
  }
  /** Место под блок высотой h; не хватает — та же колонка на следующем листе. */
  const ensure = (c: Column, h: number) => {
    if (c.y + h > BOTTOM && c.y > TOP) {
      c.page++
      c.y = TOP
      if (!pages[c.page]) frame()
    }
    go(c)
  }

  const SIZE = 10
  const LH = 13.5
  /** Подпись и значение в рамке. Длинный текст продолжается на следующем листе. */
  const box = (c: Column, label: string, value: string, x = c.x, w = c.w, minLines = 1) => {
    let lines = wrap(value || '—', SIZE, w - 16)
    ensure(c, 12 + LH * Math.min(Math.max(lines.length, minLines), 3) + 10)
    let head: string | null = label
    while (lines.length || head !== null) {
      if (head !== null) {
        text(fit(head, 8, w, true), x, c.y, 8, { bold: true, color: LABEL })
        c.y += 12
      }
      const n = Math.max(1, Math.min(lines.length, Math.floor((BOTTOM - c.y - 10) / LH)))
      const part = lines.slice(0, n)
      lines = lines.slice(n)
      const h = Math.max(part.length, head !== null ? minLines : 1) * LH + 9
      rect(x, c.y, w, h, BOX, EDGE_LINE)
      part.forEach((ln, i) => text(ln, x + 8, c.y + 5.5 + i * LH, SIZE))
      c.y += h + 9
      head = null
      if (lines.length) ensure(c, BOTTOM)
    }
  }
  /** Два поля в ряд; если значение длинное, поля встают друг под друга. */
  const pair = (c: Column, a: [string, string], b: [string, string] | null) => {
    if (!b) return box(c, a[0], a[1])
    const w = (c.w - 12) / 2
    const la = wrap(a[1] || '—', SIZE, w - 16).length
    const lb = wrap(b[1] || '—', SIZE, w - 16).length
    const lines = Math.max(la, lb)
    if (lines > 4) {
      box(c, a[0], a[1])
      box(c, b[0], b[1])
      return
    }
    ensure(c, 12 + lines * LH + 10)
    const y = c.y
    box(c, a[0], a[1], c.x, w, lines)
    c.y = y
    box(c, b[0], b[1], c.x + w + 12, w, lines)
  }
  const heading = (c: Column, s: string, room = 40) => {
    ensure(c, room)
    text(fit(caps(s), 9, c.w, true), c.x, c.y + 1, 9, { bold: true, color: BLUE })
    c.y += 16
  }

  const dateFmt = new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'short', year: 'numeric' })
  // позиция бюджета в PDF не идёт: его печатают и вешают на этаж, отдают подрядчику
  const shown = visibleFields({ ...r.schema, fields: r.schema.fields.filter((f) => f.type !== 'budget') }, r.data, input.text)
  const value = (f: FormField) => input.text(f, r.data[f.id])
  const cell = (f: FormField): [string, string] => [trData(f.label), value(f)]

  // верхний ряд: кто выдал, вид формы, справа — приоритет
  const kind = shown.find((f) => f.type === 'select')
  const author = [r.author?.full_name, dateFmt.format(new Date(r.issued_at ?? r.created_at))].filter(Boolean).join(', ')
  pair(left, [tr('Кем выдано'), author], kind ? cell(kind) : null)
  const subject = r.schema.fields.find((f) => f.type === 'subject')
  box(left, trData(subject?.label) || tr('Тема'), r.title)

  const drawPlace = (f: FormField) => {
    const place = r.data[f.id] as PlaceValue | undefined
    const grids = floorGrids(place, r, input.locations)
    heading(left, trData(f.label), 60)
    let x = left.x
    PLACE_MODES.forEach((m, i) => {
      const on = m.value === place?.mode
      const s = `${i ? '  /  ' : ''}`
      text(s, x, left.y, 9, { color: LABEL })
      x += widthOf(s, 9)
      text(m.label, x, left.y, 9, { bold: on, color: on ? TEXT : LABEL })
      x += widthOf(m.label, 9, on)
    })
    left.y += 16
    for (const g of grids) {
      // строки поровну, чтобы последний этаж не оставался один
      const n = Math.max(14, Math.ceil(g.cells.length / Math.ceil(g.cells.length / 15)))
      const step = left.w / n
      if (g.title) {
        ensure(left, 34)
        text(g.title, left.x, left.y, 8, { bold: true, color: LABEL })
        left.y += 12
      }
      for (let i = 0; i < g.cells.length; i += n) {
        ensure(left, 22)
        g.cells.slice(i, i + n).forEach((c, k) => {
          const cx = left.x + k * step
          rect(cx, left.y, step - 3, 19, c.on ? BLUE : CELL)
          const s = fit(c.label, 8.5, step - 5, true)
          text(s, cx + (step - 3 - widthOf(s, 8.5, true)) / 2, left.y + 5.5, 8.5, { bold: true, color: c.on ? WHITE : TEXT })
        })
        left.y += 22
      }
    }
    // этажи видны в сетке; помещения, тип номера и зону пишем словами
    const onlyFloors = place?.mode === 'floors' && r.location_ids.every((id) => input.locations.find((l) => l.id === id)?.kind === 'floor')
    if (grids.length === 0 || (place?.mode !== 'project' && !onlyFloors)) {
      left.y += grids.length ? 3 : 0
      const lines = wrap(value(f), SIZE, left.w - 16)
      const h = lines.length * LH + 9
      if (h < BOTTOM - TOP) {
        ensure(left, h)
        rect(left.x, left.y, left.w, h, BOX, EDGE_LINE)
        lines.forEach((ln, i) => text(ln, left.x + 8, left.y + 5.5 + i * LH, SIZE))
        left.y += h
      } else box(left, trData(f.label), value(f))
    }
    left.y += 9
  }

  const drawTable = (f: FormField) => {
    const cols = f.columns ?? []
    const w = left.w / Math.max(1, cols.length)
    const row = (cells: string[], head: boolean) => {
      const lines = cells.map((c) => wrap(c, 9, w - 10, head))
      const h = Math.max(...lines.map((l) => l.length)) * 12 + 7
      ensure(left, h)
      rect(left.x, left.y, left.w, h, head ? CELL : WHITE, EDGE_LINE)
      lines.forEach((l, k) => l.forEach((ln, i) => text(ln, left.x + k * w + 5, left.y + 4 + i * 12, 9, { bold: head })))
      left.y += h
    }
    ensure(left, 60)
    text(trData(f.label), left.x, left.y, 8, { bold: true, color: LABEL })
    left.y += 12
    row(cols.map((c) => trData(c.label)), true)
    for (const cells of r.data[f.id] as string[][]) row(cols.map((_, k) => cells[k] ?? ''), false)
    left.y += 10
  }

  const rest = shown.filter((f) => f !== kind && !RIGHT_SIDE.has(f.type))
  for (let i = 0; i < rest.length; i++) {
    const f = rest[i]
    if (f.type === 'section') {
      const next = rest[i + 1]
      const own = r.schema.fields[r.schema.fields.indexOf(f) + 1]?.type
      // у места, вложений и получателей свои заголовки; раздел, из которого всё ушло в другую колонку, не показываем
      if (next && own !== 'attachments' && own !== 'recipients' && next.type !== 'section' && next.type !== 'location') heading(left, trData(f.label), 60)
    } else if (f.type === 'location') drawPlace(f)
    else if (f.type === 'table') drawTable(f)
    else if (f.half && rest[i + 1]?.half && !['section', 'location', 'table'].includes(rest[i + 1].type)) {
      pair(left, cell(f), cell(rest[i + 1]))
      i++
    } else box(left, trData(f.label), value(f), left.x, left.w, f.type === 'textarea' ? 3 : 1)
  }

  // правая колонка
  const priority = shown.find((f) => f.type === 'priority')
  if (priority) box(right, trData(priority.label), value(priority))
  const side = shown.filter((f) => f.type === 'discipline' || f.type === 'due')
  if (side.length) pair(right, cell(side[0]), side[1] ? cell(side[1]) : null)
  const list = (title: string, lines: string[], boxed: boolean) => {
    if (!lines.length) return
    heading(right, title, 50)
    const all = lines.flatMap((s) => wrap(s, 9, right.w - (boxed ? 16 : 0)))
    while (all.length) {
      ensure(right, 24)
      const n = Math.max(1, Math.min(all.length, Math.floor((BOTTOM - right.y - 10) / 12.5)))
      const part = all.splice(0, n)
      if (boxed) rect(right.x, right.y, right.w, part.length * 12.5 + 10, BOX, EDGE_LINE)
      part.forEach((ln, i) => text(ln, right.x + (boxed ? 8 : 0), right.y + (boxed ? 6 : 0) + i * 12.5, 9))
      right.y += part.length * 12.5 + (boxed ? 10 : 0) + 10
      if (all.length) right.y = BOTTOM
    }
  }
  list(tr('Вложения'), r.files.map((f) => f.name), true)
  list(tr('Получатели'), input.recipients.length ? [input.recipients.join('  •  ')] : [], false)

  // на месте кнопок образца — подписи от руки, внизу правой колонки
  ensure(right, 52)
  const signTop = Math.max(right.y + 30, BOTTOM - 16)
  const half = (right.w - 16) / 2
  ;[tr('Выдал: подпись, дата'), tr('Получил: подпись, дата')].forEach((s, i) => {
    const x = right.x + i * (half + 16)
    rule(x, signTop, half, TEXT)
    text(fit(s, 7.5, half), x, signTop + 4, 7.5, { color: LABEL })
  })

  pages.forEach((p, i) => {
    page = p
    rule(CARD.x, H - 28, CARD.w, EDGE_LINE)
    text('CONSTRUCTION INFORMATION MANAGEMENT SYSTEM', CARD.x, H - 21, 7, { color: LABEL })
    const n = `${r.key ? `${r.key}  ·  ` : ''}${input.projectCode}  ·  ${i + 1} / ${pages.length}`
    text(n, CARD.x + CARD.w - widthOf(n, 8, true), H - 22, 8, { bold: true, color: BRONZE })
  })
  return new Blob([(await pdf.save()) as BlobPart], { type: 'application/pdf' })
}
