// Отчёт о выполнении работ (A4, PDF): итог словами, главные цифры, что требует внимания, динамика,
// разделы, здание по этажам, таблица «разделы × этажи» и виды работ по разделам. Цифры — из stats.ts, как на экране.
import { tr } from '@/lib/tr'
import { BOTTOM, CONTENT_W, createPdfKit, INK, LINE, MARGIN, MUTED, PAGE_H, PAGE_W, rgb, SOFT, type Rgb } from '@/lib/pdf-kit'
import { safeName } from '@/features/export/xlsx'
import { formatQty } from '@/features/volumes/api'
import { heatStyle } from '@/features/volumes/colors'
import { fmtDate, headline, type Attention, type HistoryPoint, type VolumeStats } from '@/features/volumes/stats'

export interface ReportInput {
  project: { code: string; name: string }
  stats: VolumeStats
  history: HistoryPoint[]
  attention: Attention[]
  asOf: string | null
}

const hex = (h: string): Rgb => rgb(parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16))
const GREEN = hex('#16a34a')
const GREEN_DONE = hex('#15803d')
const GREEN_LIGHT = hex('#86efac')
const TRACK = rgb(229, 231, 228)
const LEVEL_COLOR: Record<Attention['level'], Rgb> = { good: hex('#0aac23'), warning: hex('#d48f00'), serious: hex('#e0703d'), critical: hex('#dc3c3d') }
const LEVEL_LABEL: Record<Attention['level'], string> = { good: tr('Хорошо'), warning: tr('Внимание'), serious: tr('Важно'), critical: tr('Срочно') }
const pct = (v: number) => `${Math.round(v)}%`

export async function downloadVolumesPdf(input: ReportInput): Promise<void> {
  const { project, stats: s, history, attention, asOf } = input
  const kit = await createPdfKit()
  const { pdf, toRuns, widthOf, wrap, fit, color } = kit
  type Page = ReturnType<typeof pdf.addPage>
  const today = new Date().toISOString().slice(0, 10)

  let page: Page = pdf.addPage([PAGE_W, PAGE_H])
  let y = MARGIN // отступ от верха страницы

  const newPage = () => {
    page = pdf.addPage([PAGE_W, PAGE_H])
    y = MARGIN
  }
  const ensure = (h: number) => {
    if (y + h > BOTTOM) newPage()
  }
  /** Текст: yTop — верх строки; выравнивание по x слева, справа или по центру. */
  const text = (str: string, x: number, yTop: number, size: number, o: { bold?: boolean; c?: Rgb; align?: 'left' | 'right' | 'center'; maxW?: number } = {}) => {
    const bold = o.bold ?? false
    const t = o.maxW ? fit(str, size, o.maxW, bold) : str
    const w = widthOf(t, size, bold)
    let cx = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x
    const base = PAGE_H - yTop - size * 0.82
    for (const run of toRuns(t, bold)) {
      page.drawText(run.text, { x: cx, y: base, size, font: run.font, color: color(o.c ?? INK) })
      cx += run.font.widthOfTextAtSize(run.text, size)
    }
  }
  const rect = (x: number, yTop: number, w: number, h: number, c: Rgb) => {
    if (w <= 0 || h <= 0) return
    page.drawRectangle({ x, y: PAGE_H - yTop - h, width: w, height: h, color: color(c) })
  }
  /** Сектор кольца (углы — от «12 часов» по часовой стрелке, в радианах). */
  const sector = (cx: number, cyTop: number, r: number, ri: number, a0: number, a1: number, c: Rgb) => {
    const pt = (rad: number, ang: number) => `${(cx + rad * Math.cos(ang)).toFixed(2)} ${(cyTop + rad * Math.sin(ang)).toFixed(2)}`
    const large = a1 - a0 > Math.PI ? 1 : 0
    const d = `M ${pt(r, a0)} A ${r} ${r} 0 ${large} 1 ${pt(r, a1)} L ${pt(ri, a1)} A ${ri} ${ri} 0 ${large} 0 ${pt(ri, a0)} Z`
    page.drawSvgPath(d, { x: 0, y: PAGE_H, color: color(c) })
  }
  const ring = (cx: number, cyTop: number, r: number, ri: number, c: Rgb) => {
    sector(cx, cyTop, r, ri, -Math.PI / 2, Math.PI / 2 - 1e-4, c)
    sector(cx, cyTop, r, ri, Math.PI / 2, (Math.PI * 3) / 2 - 1e-4, c)
  }
  const hline = (yTop: number, c: Rgb = LINE, x1 = MARGIN, x2 = PAGE_W - MARGIN) =>
    page.drawLine({ start: { x: x1, y: PAGE_H - yTop }, end: { x: x2, y: PAGE_H - yTop }, thickness: 0.6, color: color(c) })
  const para = (str: string, size: number, o: { bold?: boolean; c?: Rgb; x?: number; w?: number } = {}) => {
    const lines = wrap(str, size, o.w ?? CONTENT_W, o.bold)
    for (const l of lines) {
      ensure(size * 1.4)
      text(l, o.x ?? MARGIN, y, size, { bold: o.bold, c: o.c })
      y += size * 1.4
    }
  }
  const heading = (str: string) => {
    ensure(40)
    y += 10
    text(str, MARGIN, y, 13, { bold: true })
    y += 20
  }

  // ---------------------------------------------------------------- шапка
  text(tr('Отчёт о выполнении работ'), MARGIN, y, 20, { bold: true })
  y += 28
  text(`${project.name} · ${project.code}`, MARGIN, y, 11, { maxW: CONTENT_W })
  y += 16
  text(
    [asOf ? tr('Факт на {{date}}', { date: fmtDate(asOf) }) : tr('Факта ещё нет'), tr('отчёт сформирован {{date}}', { date: fmtDate(today) })].join(' · '),
    MARGIN,
    y,
    9,
    { c: MUTED },
  )
  y += 16
  hline(y)
  y += 12
  para(headline(s, asOf), 11)
  y += 6

  // ---------------------------------------------------------------- плитки
  const last = history[history.length - 1]
  const prev = history[history.length - 2]
  const tiles: [string, string, string][] = [
    [tr('Выполнено'), pct(s.overall), tr('в среднем по позициям')],
    [tr('Позиции готовы'), `${s.done} / ${s.total}`, tr('в работе {{a}}, не начаты {{b}}', { a: s.started, b: s.notStarted })],
    [tr('Этажи готовы'), String(s.floorsDone), tr('в работе {{a}}, не начаты {{b}}', { a: s.floorsStarted, b: s.floorsNotStarted })],
    [tr('Последний факт'), asOf ? fmtDate(asOf) : '—', last && prev ? tr('+{{d}} п.п. с {{date}}', { d: (last.pct - prev.pct).toFixed(1).replace('.', ','), date: fmtDate(prev.date) }) : ''],
  ]
  const tw = (CONTENT_W - 3 * 8) / 4
  ensure(64)
  tiles.forEach(([t, v, sub], i) => {
    const x = MARGIN + i * (tw + 8)
    rect(x, y, tw, 58, SOFT)
    text(t.toUpperCase(), x + 8, y + 7, 7, { c: MUTED, maxW: tw - 16 })
    text(v, x + 8, y + 19, 17, { bold: true, maxW: tw - 16 })
    text(sub, x + 8, y + 42, 7, { c: MUTED, maxW: tw - 16 })
  })
  y += 66

  // полоса состояния позиций
  const parts: [string, number, Rgb][] = [
    [tr('Готово'), s.done, GREEN_DONE],
    [tr('В работе'), s.started, GREEN_LIGHT],
    [tr('Не начато'), s.notStarted, TRACK],
  ]
  // кольцо: части одного целого, рядом подписи с числом и долей
  ensure(80)
  const R = 34
  const RI = 21
  const cx = MARGIN + R
  const cy = y + R
  const shown = parts.filter(([, n]) => n > 0)
  let a0 = -Math.PI / 2
  const GAP = shown.length > 1 ? 0.03 : 0
  for (const [, n, c] of shown) {
    const sweep = (n / Math.max(1, s.total)) * Math.PI * 2
    const a1 = a0 + sweep
    if (sweep >= Math.PI * 2 - 1e-6) {
      ring(cx, cy, R, RI, c)
    } else {
      sector(cx, cy, R, RI, a0 + GAP / 2, a1 - GAP / 2, c)
    }
    a0 = a1
  }
  text(String(s.total), cx, cy - 8, 11, { bold: true, align: 'center' })
  text(tr('позиций'), cx, cy + 4, 6.5, { c: MUTED, align: 'center' })
  let ly = y + R - (parts.length * 15) / 2
  for (const [label, n, c] of parts) {
    rect(MARGIN + 2 * R + 18, ly + 1, 8, 8, c)
    text(`${label}: ${n} (${pct((n / Math.max(1, s.total)) * 100)})`, MARGIN + 2 * R + 32, ly, 9)
    ly += 15
  }
  y += 2 * R + 10

  // ---------------------------------------------------------------- внимание
  if (attention.length > 0) {
    heading(tr('Что требует внимания'))
    for (const a of attention) {
      const label = `${LEVEL_LABEL[a.level]}:`
      const lw = widthOf(label, 9, true) + 4
      const lines = wrap(a.text, 9, CONTENT_W - 14 - lw)
      ensure(lines.length * 13 + 3)
      rect(MARGIN, y + 2, 7, 7, LEVEL_COLOR[a.level])
      text(label, MARGIN + 14, y, 9, { bold: true })
      lines.forEach((l, k) => text(l, MARGIN + 14 + lw, y + k * 13, 9))
      y += lines.length * 13 + 3
      // подробности — по строке на работу, раздел или этаж
      const details = a.details ?? []
      const MAX = 12
      for (const d of details.slice(0, MAX)) {
        const dx = MARGIN + 14 + lw
        // название — жирным, пояснение — строкой ниже, с тем же отступом
        const subLines = d.sub ? wrap(d.sub, 8, CONTENT_W - (dx - MARGIN) - 8) : []
        ensure((1 + subLines.length) * 10.5 + 3)
        text('•', dx, y, 8, { c: MUTED })
        text(d.title, dx + 8, y, 8, { bold: true, maxW: CONTENT_W - (dx - MARGIN) - 8 })
        subLines.forEach((l, k) => text(l, dx + 8, y + (k + 1) * 10.5, 8, { c: MUTED }))
        y += (1 + subLines.length) * 10.5 + 3
      }
      if (details.length > MAX) {
        ensure(12)
        text(tr('…и ещё {{n}} — полный список в выгрузке Excel, лист «Проверить».', { n: details.length - MAX }), MARGIN + 14 + lw + 8, y, 8, { c: MUTED })
        y += 12
      }
      if (details.length) y += 4
    }
  }

  // ---------------------------------------------------------------- динамика
  heading(tr('Динамика выполнения'))
  if (history.length >= 2) {
    const H = 130
    const L = 34
    const W = CONTENT_W - L - 10
    ensure(H + 24)
    const top = y
    const d0 = Date.parse(history[0].date)
    const span = Math.max(1, Date.parse(history[history.length - 1].date) - d0)
    const px = (iso: string) => MARGIN + L + ((Date.parse(iso) - d0) / span) * W
    const py = (v: number) => top + (1 - Math.min(100, v) / 100) * H
    for (const v of [0, 25, 50, 75, 100]) {
      hline(py(v), TRACK, MARGIN + L, MARGIN + L + W)
      text(`${v}%`, MARGIN + L - 5, py(v) - 4, 7, { c: MUTED, align: 'right' })
    }
    for (let i = 1; i < history.length; i++) {
      const a = history[i - 1]
      const b = history[i]
      page.drawLine({ start: { x: px(a.date), y: PAGE_H - py(a.pct) }, end: { x: px(b.date), y: PAGE_H - py(b.pct) }, thickness: 1.6, color: color(GREEN) })
    }
    for (const p of history) page.drawCircle({ x: px(p.date), y: PAGE_H - py(p.pct), size: 2.6, color: color(GREEN), borderColor: color(rgb(255, 255, 255)), borderWidth: 1 })
    const lp = history[history.length - 1]
    text(pct(lp.pct), px(lp.date), py(lp.pct) - 14, 8, { bold: true, align: 'right' })
    text(fmtDate(history[0].date), MARGIN + L, top + H + 5, 7, { c: MUTED })
    text(fmtDate(lp.date), MARGIN + L + W, top + H + 5, 7, { c: MUTED, align: 'right' })
    y = top + H + 20
  } else {
    para(history.length === 1 ? tr('Пока одна сводка ({{date}}: {{pct}}) — динамика появится после следующей.', { date: fmtDate(history[0].date), pct: pct(history[0].pct) }) : tr('Факта ещё нет.'), 9, { c: MUTED })
  }

  // ---------------------------------------------------------------- разделы
  const bars = (rows: { label: string; pct: number; note?: string }[], labelW: number) => {
    const barX = MARGIN + labelW + 8
    const barW = CONTENT_W - labelW - 8 - 40
    for (const r of rows) {
      ensure(16)
      text(r.label, MARGIN, y + 1, 8.5, { maxW: labelW })
      rect(barX, y + 2, barW, 8, TRACK)
      rect(barX, y + 2, (Math.min(100, r.pct) / 100) * barW, 8, r.pct >= 99.5 ? GREEN_DONE : GREEN)
      text(pct(r.pct), PAGE_W - MARGIN, y + 1, 8.5, { bold: true, align: 'right' })
      y += 15
    }
  }
  heading(tr('По разделам'))
  bars(
    s.sections.map((g) => ({ label: `${g.label} (${g.done}/${g.n})`, pct: g.pct })),
    190,
  )

  // ---------------------------------------------------------------- этажи
  heading(tr('По этажам'))
  bars(
    [...s.floors].map((f) => ({ label: f.label, pct: f.pct })),
    150,
  )

  // ---------------------------------------------------------------- разделы × этажи
  newPage()
  heading(tr('Разделы × этажи, % выполнения'))
  const labelW = 120
  const maxCols = Math.max(1, Math.floor((CONTENT_W - labelW) / 15))
  for (let from = 0; from < s.floors.length; from += maxCols) {
    const cols = s.floors.slice(from, from + maxCols)
    const cw = Math.min(26, (CONTENT_W - labelW) / cols.length)
    const multi = new Set(s.floors.filter((f) => !f.whole).map((f) => f.parent)).size > 1
    ensure((multi ? 26 : 14) + s.sections.length * 13)
    if (multi) {
      // строка с кодом корпуса над его этажами, номера этажей — без кода
      let i = 0
      while (i < cols.length) {
        let j = i
        while (j + 1 < cols.length && cols[j + 1].parent === cols[i].parent) j++
        const x = MARGIN + labelW + i * cw
        const w = (j - i + 1) * cw
        if (cols[i].parent !== '~') text(cols[i].parent, x + w / 2, y, 6.5, { c: MUTED, align: 'center', maxW: w - 2 })
        rect(x + 1, y + 9, w - 2, 0.5, TRACK)
        i = j + 1
      }
      y += 12
    }
    cols.forEach((f, i) => text(f.whole ? 'Σ' : multi ? f.local : f.short, MARGIN + labelW + i * cw + cw / 2, y, 6.5, { c: MUTED, align: 'center', maxW: cw - 1 }))
    y += 11
    for (const sec of s.sections) {
      ensure(13)
      text(sec.label, MARGIN, y + 2, 7, { maxW: labelW - 4 })
      cols.forEach((f, i) => {
        const c = s.cells.get(`${sec.key}|${f.key}`)
        const x = MARGIN + labelW + i * cw
        if (!c) {
          text('·', x + cw / 2, y + 2, 7, { c: MUTED, align: 'center' })
          return
        }
        const st = heatStyle(c.pct)
        rect(x + 0.5, y, cw - 1, 11.5, st.background ? hex(st.background) : TRACK)
        text(String(Math.round(c.pct)), x + cw / 2, y + 2.5, 6.5, { c: st.color ? hex(st.color) : MUTED, align: 'center' })
      })
      y += 13
    }
    y += 8
  }
  ensure(14)
  text(tr('Цвет — процент выполнения: серый — не начато, тёмно-зелёный — готово. Точка — работы нет на этом этаже.'), MARGIN, y, 7, { c: MUTED, maxW: CONTENT_W })
  y += 14

  // ---------------------------------------------------------------- виды работ
  heading(tr('Виды работ по разделам'))
  const COLS = { name: 220, unit: 40, plan: 70, done: 70, pct: 40 }
  const xs = {
    name: MARGIN,
    unit: MARGIN + COLS.name,
    plan: MARGIN + COLS.name + COLS.unit + COLS.plan,
    done: MARGIN + COLS.name + COLS.unit + COLS.plan + COLS.done,
    pct: MARGIN + COLS.name + COLS.unit + COLS.plan + COLS.done + COLS.pct,
  }
  const head = () => {
    rect(MARGIN, y, CONTENT_W, 14, SOFT)
    text(tr('Работа'), xs.name + 4, y + 3, 7.5, { bold: true })
    text(tr('Ед.'), xs.unit + 4, y + 3, 7.5, { bold: true })
    text(tr('План'), xs.plan - 4, y + 3, 7.5, { bold: true, align: 'right' })
    text(tr('Сделано'), xs.done - 4, y + 3, 7.5, { bold: true, align: 'right' })
    text('%', xs.pct - 4, y + 3, 7.5, { bold: true, align: 'right' })
    text(tr('Мест готово'), xs.pct + 6, y + 3, 7.5, { bold: true })
    y += 16
  }
  ensure(30)
  head()
  for (const sec of s.sections) {
    const list = s.works.filter((w) => w.key.startsWith(`${sec.key}|`))
    if (list.length === 0) continue
    if (y + 28 > BOTTOM) {
      newPage()
      head()
    }
    text(`${sec.label} — ${pct(sec.pct)}`, MARGIN + 4, y + 2, 8.5, { bold: true })
    y += 14
    for (const w of list) {
      if (y + 13 > BOTTOM) {
        newPage()
        head()
      }
      text(w.name, xs.name + 4, y + 1, 7.5, { maxW: COLS.name - 8 })
      text(w.unit, xs.unit + 4, y + 1, 7.5, { maxW: COLS.unit - 6 })
      text(formatQty(w.plan), xs.plan - 4, y + 1, 7.5, { align: 'right' })
      text(formatQty(w.doneQty), xs.done - 4, y + 1, 7.5, { align: 'right' })
      text(pct(w.pct), xs.pct - 4, y + 1, 7.5, { align: 'right', bold: true })
      const bw = PAGE_W - MARGIN - xs.pct - 40
      rect(xs.pct + 6, y + 3, bw, 5, TRACK)
      rect(xs.pct + 6, y + 3, (w.placesDone / Math.max(1, w.places)) * bw, 5, GREEN)
      text(`${w.placesDone}/${w.places}`, PAGE_W - MARGIN, y + 1, 7, { c: MUTED, align: 'right' })
      y += 12
      hline(y - 1.5, SOFT)
    }
    y += 4
  }

  // ---------------------------------------------------------------- колонтитулы
  const pages = pdf.getPages()
  pages.forEach((p, i) => {
    page = p
    hline(PAGE_H - 34, LINE)
    text(`${project.code} · ${tr('Отчёт о выполнении работ')} · ${fmtDate(today)}`, MARGIN, PAGE_H - 28, 7, { c: MUTED })
    text(tr('стр. {{i}} из {{n}}', { i: i + 1, n: pages.length }), PAGE_W - MARGIN, PAGE_H - 28, 7, { c: MUTED, align: 'right' })
  })

  const bytes = await pdf.save()
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${safeName(`${asOf ?? today} ${project.code} ${tr('Отчёт о выполнении работ')}`)}.pdf`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
