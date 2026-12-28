import { formStatus, type FormRecord } from '@/features/forms/api'
import { PLACE_MODES, PRIORITIES, PRIORITY_LABELS, type FormField, type PlaceMode, type PlaceValue } from '@/features/forms/schema'
import { orderKey, type LocationRow } from '@/features/locations/api'
import { currentLocale } from '@/lib/i18n'
import { createPdfKit, loadPhotos, rgb, type Rgb } from '@/lib/pdf-kit'
import { tr, trData } from '@/lib/tr'

// Бланк повторяет образец заказчика «PMP Site Instruction A4»: размеры, цвета и порядок разделов взяты из него.
// Ответы впечатываются в клетки, выбранное отмечено галочкой, пустые клетки остаются для записи от руки.
const W = 595.28
const H = 841.89
const X = 30
const CW = W - X * 2
/** Ниже — примечание и номер листа */
const BOTTOM = 802
const TOP = 27

const DARK = rgb(48, 55, 61)
const BRONZE = rgb(168, 123, 85)
const SAND = rgb(211, 183, 159)
const BLUE = rgb(54, 87, 121)
const BAND = rgb(233, 237, 241)
const LINE = rgb(210, 215, 219)
const TICK = rgb(135, 145, 154)
const FOOT = rgb(89, 99, 111)
const WHITE = rgb(255, 255, 255)

/** Заглавные буквы — кроме грузинских: у них другой набор знаков, которого в шрифте нет. */
const caps = (s: string) => (/[\u10a0-\u10ff]/.test(s) ? s : s.toUpperCase())

const PLACE_NAMES: Partial<Record<PlaceMode, string>> = { floors: tr('Выбранные этажи'), rooms: tr('Отдельные помещения'), area: tr('Зона или участок') }

interface Tick {
  label: string
  on: boolean
}

/** Этажи проекта по корпусам и какие из них выбраны. Помещение отмечает свой этаж. */
function floorGrids(record: Pick<FormRecord, 'whole_project' | 'location_ids'>, rows: LocationRow[]): { title: string; cells: Tick[] }[] {
  const picked = rows.filter((r) => record.location_ids.includes(r.id)).map((r) => r.path)
  const byId = new Map(rows.map((r) => [r.id, r]))
  const groups = new Map<string | null, LocationRow[]>()
  for (const r of rows) if (r.kind === 'floor') groups.set(r.parent_id, [...(groups.get(r.parent_id) ?? []), r])
  const on = (f: LocationRow) => record.whole_project || picked.some((p) => p === f.path || p.startsWith(`${f.path}.`) || f.path.startsWith(`${p}.`))
  const grids = [...groups.entries()].map(([parent, floors]) => ({
    title: groups.size > 1 ? trData(byId.get(parent ?? '')?.name) : '',
    cells: floors.sort((a, b) => orderKey(a) - orderKey(b)).map((f) => ({ label: /^F0*\d+$/.test(f.code) ? String(Number(f.code.slice(1))) : f.code, on: on(f) })),
  }))
  // несколько корпусов: печатаем только те, которых форма касается
  const touched = grids.filter((g) => g.cells.some((c) => c.on))
  return touched.length ? touched : grids.length === 1 ? grids : []
}

/** Виды вложений по именам файлов */
function fileKinds(names: string[]): Tick[] {
  const kind = (n: string) =>
    /sketch|эскиз|скетч|ესკიზ/i.test(n) ? 'sketch' : /\.pdf$/i.test(n) ? 'pdf' : /\.(dwg|dxf)$/i.test(n) ? 'dwg' : /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(n) ? 'photo' : 'other'
  const has = new Set(names.map(kind))
  return [
    { label: 'PDF', on: has.has('pdf') },
    { label: 'DWG', on: has.has('dwg') },
    { label: tr('Фото'), on: has.has('photo') },
    { label: tr('Эскиз'), on: has.has('sketch') },
    { label: tr('Другое'), on: has.has('other') },
  ]
}

export interface FormPdfInput {
  record: FormRecord
  projectName: string
  projectCode: string
  text: (f: FormField, v: unknown) => string
  locations: LocationRow[]
  /** Должность автора в проекте */
  authorRole: string
  /** Должности, которые получают форму всегда */
  mandatory: string[]
  /** Подрядчики проекта: отмечены те, кому форма направлена */
  contractors: Tick[]
  /** Остальные получатели поимённо */
  others: string[]
  /** Временный адрес файла из хранилища: приложенные фото печатаются листами после бланка */
  urlOf: (storageKey: string) => Promise<string>
}

/** Заполненная форма на A4, приложенные фото — следующими листами. Можно распечатать и повесить на этаже. */
export async function buildFormPdf(input: FormPdfInput): Promise<Blob> {
  const { record: r } = input
  const [{ pdf, toRuns, widthOf, wrap, fit, color, drawPhotos }, photos] = await Promise.all([createPdfKit(), loadPhotos(r.files.flatMap((f) => f.file ?? []), input.urlOf)])
  let page!: ReturnType<typeof pdf.addPage>
  let y = TOP
  /** Плотный вид: клетки ниже — когда бланк иначе не помещается на лист */
  let tight = false

  const text = (s: string, x: number, top: number, size: number, o: { bold?: boolean; color?: Rgb } = {}) => {
    let cx = x
    for (const run of toRuns(s, !!o.bold)) {
      page.drawText(run.text, { x: cx, y: H - top - size * 0.8, size, font: run.font, color: color(o.color ?? DARK) })
      cx += run.font.widthOfTextAtSize(run.text, size)
    }
  }
  const fill = (x: number, top: number, w: number, h: number, c: Rgb) => page.drawRectangle({ x, y: H - top - h, width: w, height: h, color: color(c) })
  const frame = (x: number, top: number, w: number, h: number) => page.drawRectangle({ x, y: H - top - h, width: w, height: h, borderColor: color(LINE), borderWidth: 1 })
  const line = (x1: number, y1: number, x2: number, y2: number, c: Rgb, thickness: number) =>
    page.drawLine({ start: { x: x1, y: H - y1 }, end: { x: x2, y: H - y2 }, thickness, color: color(c) })
  const newPage = () => {
    page = pdf.addPage([W, H])
    y = TOP
  }
  const ensure = (h: number) => {
    if (y + h > BOTTOM) newPage()
  }

  /** Квадрат с галочкой */
  const tick = (x: number, top: number, size: number, on: boolean) => {
    if (on) fill(x, top, size, size, BLUE)
    page.drawRectangle({ x, y: H - top - size, width: size, height: size, borderColor: color(on ? BLUE : TICK), borderWidth: 1 })
    if (!on) return
    line(x + size * 0.2, top + size * 0.52, x + size * 0.42, top + size * 0.75, WHITE, 1.3)
    line(x + size * 0.42, top + size * 0.75, x + size * 0.82, top + size * 0.26, WHITE, 1.3)
  }
  /** Ряд отметок; не поместились — следующая строка. */
  const ticks = (items: Tick[]) => {
    let x = 38
    for (const it of items) {
      const label = fit(it.label, 8.2, CW - 40, it.on)
      const w = 14 + widthOf(label, 8.2, it.on)
      if (x > 38 && x + w > X + CW - 6) {
        x = 38
        y += 15
        ensure(15)
      }
      tick(x, y, 9, it.on)
      text(label, x + 14, y, 8.2, { bold: it.on })
      x += w + 13
    }
    y += 9
  }
  const band = (() => {
    let n = 0
    const f = (title: string, room = 70) => {
      if (y > TOP) y += tight ? 6 : 9
      ensure(21 + room)
      n++
      fill(X, y, CW, 21, BAND)
      text(String(n).padStart(2, '0'), 38, y + 6, 10, { bold: true, color: BLUE })
      text(fit(caps(title), 10, CW - 40, true), 59, y + 6, 10, { bold: true, color: BLUE })
      y += 21
    }
    f.reset = () => (n = 0)
    return f
  })()

  const VALUE = 9
  const LH = 11.5
  /** Клетки в ряд: подпись сверху, ответ под ней. Высота — по самому длинному ответу. */
  const cells = (row: { label: string; value: string; w: number }[]) => {
    const texts = row.map((c) => (c.value ? wrap(c.value, VALUE, c.w - 14) : []))
    let from = 0
    const total = Math.max(1, ...texts.map((t) => t.length))
    do {
      const one = tight ? 28 : 35
      ensure(one)
      const room = Math.max(1, Math.floor((BOTTOM - y - one) / LH) + 1)
      const n = Math.min(total - from, room)
      const h = one + (n - 1) * LH
      let x = X
      row.forEach((c, i) => {
        frame(x, y, c.w, h)
        if (from === 0) text(fit(c.label, 8, c.w - 12, true), x + 7, y + (tight ? 4 : 6), 8, { bold: true })
        texts[i].slice(from, from + n).forEach((ln, k) => text(ln, x + 7, y + (tight ? 14.5 : 19) + k * LH, VALUE))
        x += c.w
      })
      y += h
      from += n
    } while (from < total)
  }
  /** Большое поле для текста с линейками, как на бумажном бланке; длинный текст идёт плотнее и без линеек. */
  const writing = (value: string, label: string, minH: number) => {
    const head = label ? 14 : 0
    const lines = value ? wrap(value, 9.5, CW - 16) : []
    const ruled = Math.floor((minH - head - 3) / 22)
    if (lines.length <= ruled) {
      ensure(minH)
      frame(X, y, CW, minH)
      if (label) text(fit(label, 8, CW - 14, true), X + 7, y + 6, 8, { bold: true })
      for (let i = 1; i < ruled; i++) line(38, y + head + 1 + i * 22, W - 38, y + head + 1 + i * 22, LINE, 1)
      lines.forEach((ln, i) => text(ln, 38, y + head + 10 + i * 22, 9.5))
      y += minH
      return
    }
    let from = 0
    while (from < lines.length) {
      ensure(60)
      const top = from === 0 ? head : 0
      const n = Math.max(1, Math.min(lines.length - from, Math.floor((BOTTOM - y - top - 12) / 13)))
      const h = Math.max(from === 0 && n === lines.length ? minH : 0, n * 13 + top + 12)
      frame(X, y, CW, h)
      if (top) text(fit(label, 8, CW - 14, true), X + 7, y + 6, 8, { bold: true })
      lines.slice(from, from + n).forEach((ln, i) => text(ln, 38, y + top + 7 + i * 13, 9.5))
      y += h
      from += n
      if (from < lines.length) newPage()
    }
  }
  const table = (f: FormField) => {
    const cols = f.columns ?? []
    const w = CW / Math.max(1, cols.length)
    const row = (vals: string[], head: boolean) => {
      const lines = vals.map((c) => wrap(c, 8.5, w - 12, head))
      const h = Math.max(...lines.map((l) => l.length)) * 11.5 + 7
      if (y + h > BOTTOM) {
        newPage()
        if (!head) row(cols.map((c) => trData(c.label)), true)
      }
      if (head) fill(X, y, CW, h, BAND)
      lines.forEach((l, k) => {
        frame(X + k * w, y, w, h)
        l.forEach((ln, i) => text(ln, X + k * w + 7, y + 4 + i * 11.5, 8.5, { bold: head }))
      })
      y += h
    }
    ensure(60)
    text(fit(trData(f.label), 8, CW, true), X + 7, y + 2, 8, { bold: true })
    y += 14
    row(cols.map((c) => trData(c.label)), true)
    const data = (r.data[f.id] as string[][] | undefined) ?? []
    for (const vals of data.length ? data : [[], [], []]) row(cols.map((_, k) => vals[k] ?? ''), false)
  }

  const fields = r.schema.fields
  const byType = (t: FormField['type']) => fields.find((f) => f.type === t)
  const value = (f: FormField | undefined) => (f ? input.text(f, r.data[f.id]) : '')
  // образец Site Instruction узнаём по его полям: у него подписи разделов — как на бланке заказчика
  const instruction = fields.find((f) => f.id === 'instruction' && f.type === 'textarea')
  const drawing = instruction && fields.find((f) => f.id === 'drawing')
  const kind = byType('select')
  const subject = byType('subject')
  const priority = byType('priority')
  const discipline = byType('discipline')
  const due = byType('due')
  const attachments = byType('attachments')
  const recipients = byType('recipients')
  const placed = new Set<FormField | undefined>([kind, subject, priority, discipline, due, attachments, recipients, drawing])

  // остальные поля — в порядке формы, под своими разделами; место всегда отдельным разделом
  const groups: { title: string; fields: FormField[] }[] = [{ title: '', fields: [] }]
  for (const f of fields) {
    if (f.type === 'section') groups.push({ title: trData(f.label), fields: [] })
    // позиция бюджета в PDF не идёт: его печатают и вешают на этаж, отдают подрядчику
    else if (placed.has(f) || f.type === 'budget') continue
    else if (f.type === 'location') groups.push({ title: tr('Место выполнения'), fields: [f] }, { title: groups[groups.length - 1].title, fields: [] })
    else groups[groups.length - 1].fields.push(f)
  }

  const name = trData(r.template_name)
  const dateTime = new Intl.DateTimeFormat(currentLocale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const day = new Intl.DateTimeFormat(currentLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' })
  const closed = r.events.findLast((e) => e.action === 'closed' || e.action === 'close')

  const drawPlace = (f: FormField) => {
    const p = r.data[f.id] as PlaceValue | undefined
    band(tr('Место выполнения'), 100)
    y += 8
    ticks(PLACE_MODES.map((m) => ({ label: PLACE_NAMES[m.value] ?? m.label, on: p?.mode === m.value })))
    y += 11
    for (const g of floorGrids(r, input.locations)) {
      if (g.title) {
        ensure(34)
        text(fit(g.title, 8, CW - 16, true), 38, y, 8, { bold: true })
        y += 13
      }
      for (let i = 0; i < g.cells.length; i += 15) {
        ensure(21)
        g.cells.slice(i, i + 15).forEach((c, k) => {
          tick(38 + k * 34.5, y, 12, c.on)
          text(fit(c.label, 8, 19, c.on), 53 + k * 34.5, y + 2, 8, { bold: c.on })
        })
        y += 21
      }
      y += 2
    }
    const onlyFloors = p?.mode === 'floors' && r.location_ids.every((id) => input.locations.find((l) => l.id === id)?.kind === 'floor')
    cells([{ label: tr('Номера помещений / тип номера / зона / система'), value: !p || p.mode === 'project' || onlyFloors ? '' : value(f), w: CW }])
  }

  const plain = (list: FormField[], minH: number) => {
    for (let i = 0; i < list.length; i++) {
      const f = list[i]
      const next = list[i + 1]
      const simple = (x: FormField | undefined) => !!x && !['select', 'multiselect', 'textarea', 'table', 'checkbox'].includes(x.type)
      if (f.type === 'textarea') writing(value(f), f === instruction ? '' : trData(f.label), f === instruction ? minH : Math.min(minH, 83))
      else if (f.type === 'table') table(f)
      else if (f.type === 'checkbox') {
        y += 6
        ensure(16)
        ticks([{ label: trData(f.label), on: r.data[f.id] === true }])
        y += 5
      } else if (f.type === 'select' || f.type === 'multiselect') {
        const v = r.data[f.id]
        y += 6
        ensure(36)
        text(fit(trData(f.label), 8, CW - 16, true), 38, y, 8, { bold: true })
        y += 13
        ticks((f.options ?? []).map((o) => ({ label: trData(o.label), on: Array.isArray(v) ? v.includes(o.id) : v === o.id })))
        y += 6
      } else if (f.half && next?.half && simple(next)) {
        cells([f, next].map((c) => ({ label: trData(c.label), value: value(c), w: CW / 2 })))
        i++
      } else cells([{ label: trData(f.label), value: value(f), w: CW }])
    }
  }

  const draw = (minH: number) => {
    band.reset()
    newPage()
    // шапка
    fill(X, 27, CW, 63, DARK)
    ;[['P', WHITE], ['M', BRONZE], ['P', WHITE]].reduce((x, [s, c]) => {
      text(s as string, x, 43, 29, { bold: true, color: c as Rgb })
      return x + widthOf(s as string, 29, true) + 1
    }, 42)
    const status = caps(formStatus({ ...r, flow: r.schema.flow }).label)
    const sw = widthOf(status, 8, true)
    text(status, X + CW - 12 - sw, 41, 8, { bold: true, color: SAND })
    text('PROJECT MANAGEMENT PLATFORM', 130, 40, 10, { bold: true, color: WHITE })
    text(fit(r.template_name === 'Site Instruction' ? tr('БЛАНК SITE INSTRUCTION') : caps(name), 15, CW - 112, true), 130, 56, 15, { bold: true, color: WHITE })
    text(fit(caps(input.projectName), 8, CW - 112), 130, 75, 8, { color: SAND })
    y = 100
    cells([
      { label: instruction ? tr('Номер документа') : tr('Номер'), value: r.key ?? '', w: 130 },
      { label: tr('Дата / время'), value: dateTime.format(new Date(r.issued_at ?? r.created_at)), w: 130 },
      { label: tr('Кем выдано / должность'), value: [r.author?.full_name, input.authorRole].filter(Boolean).join(' / '), w: CW - 260 },
    ])

    band(instruction ? tr('Данные указания') : tr('Общие сведения'))
    y += 9
    if (kind) {
      ticks((kind.options ?? []).map((o) => ({ label: trData(o.label), on: r.data[kind.id] === o.id })))
      y += 10
    }
    if (priority) {
      ensure(16)
      ticks(PRIORITIES.map((p) => ({ label: PRIORITY_LABELS[p], on: r.data[priority.id] === p })))
      y += 7
    }
    const title = { label: trData(subject?.label) || tr('Тема'), value: r.title }
    // вид работ на образце не предусмотрен: клетка появляется, только если он указан
    if (value(discipline)) cells([{ ...title, w: CW * 0.66 }, { label: trData(discipline!.label), value: value(discipline), w: CW * 0.34 }])
    else cells([{ ...title, w: CW }])

    // ответственный и срок стоят под текстом указания, а если текста в форме нет — под общими сведениями
    const mainGroup = groups.find((g) => g.fields.some((f) => f.type === 'textarea')) ?? groups[0]
    const responsible = () => {
      const row: { label: string; value: string }[] = []
      if (recipients) row.push({ label: tr('Ответственный подрядчик / лицо'), value: input.contractors.filter((c) => c.on).map((c) => c.label).join(', ') })
      if (due) row.push({ label: instruction ? tr('Срок исполнения') : trData(due.label), value: value(due) })
      if (row.length) cells(row.map((c) => ({ ...c, w: CW / row.length })))
    }
    for (const g of groups) {
      if (g.fields[0]?.type === 'location') drawPlace(g.fields[0])
      else {
        if (g !== groups[0] && g.fields.length) {
          band(instruction && g.fields.includes(instruction) ? tr('Указание / что выполнить') : g.title || tr('Дополнительно'))
          y += 5
        }
        plain(g.fields, minH)
      }
      if (g === mainGroup) responsible()
    }

    if (attachments) {
      y += 1
      band(tr('Вложения / ссылки'), 60)
      y += 8
      ticks(fileKinds(r.files.map((f) => f.name)))
      y += 7
      cells([{ label: tr('Имя файла / № чертежа / ревизия'), value: [value(drawing), r.files.map((f) => f.name).join(', ')].filter(Boolean).join(', '), w: CW }])
    }

    band(recipients ? tr('Рассылка и подтверждение') : tr('Подтверждение'), recipients ? 100 : 50)
    if (recipients) {
      y += 8
      if (input.mandatory.length) {
        for (const ln of wrap(tr('Обязательно: {{list}}', { list: input.mandatory.join(', ') }), 8.2, CW - 16, true)) {
          text(ln, 38, y, 8.2, { bold: true })
          y += 11
        }
        y += 5
      }
      ticks([...input.contractors, { label: tr('Другое'), on: input.others.length > 0 }])
      y += 7
      cells([{ label: tr('Другие получатели / подрядчик'), value: input.others.join(', '), w: CW }])
    }
    y += 6
    ensure(35)
    cells([
      { label: tr('Выдал / подпись'), value: '', w: CW / 3 },
      { label: tr('Получил / подпись'), value: '', w: CW / 3 },
      { label: tr('Проверил / дата'), value: r.closed_at ? [closed?.actor?.full_name, day.format(new Date(r.closed_at))].filter(Boolean).join(', ') : '', w: CW / 3 },
    ])
  }

  // чтобы бланк остался на одном листе, сначала ужимаем пустое место под текст, затем клетки; не вышло — обычный вид на нескольких листах
  const views: [number, boolean][] = [[113, false], [91, false], [69, false], [113, true], [69, true], [47, true], [113, false]]
  for (const [minH, dense] of views) {
    while (pdf.getPageCount()) pdf.removePage(0)
    tight = dense
    draw(minH)
    if (pdf.getPageCount() === 1) break
  }

  await drawPhotos(photos, {
    x: X,
    w: CW,
    bottom: BOTTOM,
    newPage: (first) => {
      newPage()
      if (first) {
        band(tr('Фото'), 0)
        y += 10
      }
      return { page, top: y }
    },
  })

  const all = pdf.getPages()
  all.forEach((p, i) => {
    page = p
    const right = `${r.key ? `${r.key}  ·  ` : ''}${input.projectCode}  ·  ${i + 1} / ${all.length}`
    text(right, X + CW - widthOf(right, 7.4), 809.5, 7.4, { color: FOOT })
    if (instruction) text(fit(tr('Изменения проекта требуют согласования до выполнения. Все указания регистрируются в DCC.'), 7.4, CW - 110), X, 809.5, 7.4, { color: FOOT })
  })
  return new Blob([(await pdf.save()) as BlobPart], { type: 'application/pdf' })
}
