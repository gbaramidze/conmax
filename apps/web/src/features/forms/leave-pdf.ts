import type { FormRecord } from '@/features/forms/api'
import { DEFAULT_LIMITS, leaveField, leaveLeft, type LeaveKind, type LeaveUsed, type LeaveValue } from '@/features/forms/leave'
import type { FormField } from '@/features/forms/schema'
import { currentLocale } from '@/lib/i18n'
import { createPdfKit, loadPhotos, rgb, type Rgb } from '@/lib/pdf-kit'
import { tr, trData } from '@/lib/tr'

// Заявление на отпуск на A4 — по бланку «შვებულების ფორმა – Geverse» (Excel): порядок разделов, цвета и подписи взяты из него.
const W = 595.28
const H = 841.89
const X = 40
const CW = W - X * 2
const TOP = 28
const BOTTOM = H - 28

const INK = rgb(51, 51, 51)
const NAVY = rgb(31, 73, 125)
const PALE = rgb(184, 204, 228)
const GRID = rgb(166, 166, 166)
const NOTE = rgb(102, 102, 102)
const GREEN = rgb(0, 97, 0)
const RED = rgb(176, 32, 32)
const BLACK = rgb(0, 0, 0)
const WHITE = rgb(255, 255, 255)

export interface LeavePdfInput {
  record: FormRecord
  /** Должность автора в проекте */
  authorRole: string
  used: LeaveUsed
  text: (f: FormField, v: unknown) => string
  /** Временный адрес файла из хранилища: приложенные фото печатаются листами после бланка */
  urlOf: (storageKey: string) => Promise<string>
}

/** Эти блоки в бланк не печатаются: место для них уже есть или они внутренние. */
const SKIP = new Set<FormField['type']>(['subject', 'leave', 'section', 'recipients', 'attachments', 'budget'])

export async function buildLeavePdf({ record: r, authorRole, used, text: answer, urlOf }: LeavePdfInput): Promise<Blob> {
  const [{ pdf, toRuns, widthOf, wrap, fit, color, drawPhotos }, photos] = await Promise.all([createPdfKit(), loadPhotos(r.files.flatMap((f) => f.file ?? []), urlOf)])
  const field = leaveField(r.schema)!
  const limits = field.limits ?? DEFAULT_LIMITS
  const leave = (r.data[field.id] ?? {}) as LeaveValue
  let page = pdf.addPage([W, H])
  let y = TOP

  const text = (s: string, x: number, top: number, size: number, o: { bold?: boolean; color?: Rgb } = {}) => {
    let cx = x
    for (const run of toRuns(s, !!o.bold)) {
      page.drawText(run.text, { x: cx, y: H - top - size * 0.8, size, font: run.font, color: color(o.color ?? INK) })
      cx += run.font.widthOfTextAtSize(run.text, size)
    }
  }
  const centered = (s: string, x: number, w: number, top: number, size: number, o: { bold?: boolean; color?: Rgb } = {}) => {
    const line = fit(s, size, w - 8, o.bold)
    text(line, x + (w - widthOf(line, size, o.bold)) / 2, top, size, o)
  }
  const box = (x: number, top: number, w: number, h: number, bg?: Rgb) => page.drawRectangle({ x, y: H - top - h, width: w, height: h, color: bg && color(bg), borderColor: color(GRID), borderWidth: 1 })
  const rule = (x1: number, x2: number, top: number, c: Rgb, thickness: number) => page.drawLine({ start: { x: x1, y: H - top }, end: { x: x2, y: H - top }, thickness, color: color(c) })
  /** Рамка вокруг листа, как на бланке; у последнего листа — по содержимому. */
  const finish = (bottom: number) => page.drawRectangle({ x: X, y: H - bottom, width: CW, height: bottom - TOP, borderColor: color(BLACK), borderWidth: 1.4 })
  const ensure = (h: number) => {
    if (y + h <= BOTTOM) return
    finish(BOTTOM)
    page = pdf.addPage([W, H])
    y = TOP + 10
  }
  const section = (title: string, room: number) => {
    ensure(24 + room)
    y += 12
    text(fit(title, 11, CW - 12, true), X + 6, y, 11, { bold: true })
    y += 17
  }
  /** Шапка таблицы: белым по синему */
  const head = (cols: { label: string; w: number }[]) => {
    let x = X
    for (const c of cols) {
      box(x, y, c.w, 21, NAVY)
      centered(c.label, x, c.w, y + 6.5, 9, { bold: true, color: WHITE })
      x += c.w
    }
    y += 21
  }
  const half = CW / 2
  const pair = (a: string, b: string) => [{ label: a, w: half }, { label: b, w: half }]

  const two = new Intl.DateTimeFormat(currentLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' })
  const dateOf = (s: string | undefined) => (s ? two.format(new Date(s.length === 10 ? `${s}T00:00:00` : s)) : '')
  const BLANK_DATE = '____ / ____ / ______'
  const days = (n: number) => tr('{{n}} дн.', { n })
  const sent = r.events.findLast((e) => e.action === 'submitted' || e.action === 'issued')?.created_at
  const approved = r.events.findLast((e) => e.action === 'approve')
  const cancelled = r.status === 'cancelled' ? r.events.findLast((e) => e.action === 'cancel') : undefined
  const rejected = r.rejected_at ? cancelled : undefined
  const decision = rejected ?? approved

  // шапка: логотип, название, номер
  if (field.logo) {
    const img = field.logo.startsWith('data:image/png') ? await pdf.embedPng(field.logo) : await pdf.embedJpg(field.logo)
    const k = Math.min(150 / img.width, 46 / img.height)
    page.drawImage(img, { x: X + 10, y: H - TOP - 8 - img.height * k, width: img.width * k, height: img.height * k })
    y += 46
  }
  if (r.key) text(r.key, X + CW - 8 - widthOf(r.key, 9, true), TOP + 9, 9, { bold: true, color: NOTE })
  y += 12
  for (const line of wrap(trData(r.template_name), 17, CW - 40, true)) {
    centered(line, X, CW, y, 17, { bold: true })
    y += 22
  }
  centered(tr('Заполняет сотрудник'), X, CW, y, 9)
  y += 16
  rule(X, X + CW, y, BLACK, 1.4)
  const applied = `${tr('Дата заявления')}: ${dateOf(sent) || BLANK_DATE}`
  text(applied, X + CW - 6 - widthOf(applied, 9), y + 6, 9)
  // отменил сам автор или отменили уже согласованное: бланк не должен выглядеть действующим
  if (cancelled && !rejected) text(fit(`${tr('Отменено')} ${dateOf(cancelled.created_at)}${cancelled.note ? `: ${cancelled.note}` : ''}`, 9, CW * 0.6, true), X + 6, y + 6, 9, { bold: true, color: RED })
  y += 16

  // I. сотрудник: первое поле формы (компания) и имя — в таблице, остальное строками под ней
  const extra = r.schema.fields
    .filter((f) => !SKIP.has(f.type))
    .map((f) => ({ label: trData(f.label), value: f.type === 'table' ? ((r.data[f.id] as string[][] | undefined) ?? []).map((row) => row.filter(Boolean).join(' · ')).join('\n') : answer(f, r.data[f.id]) }))
  section(tr('I. Информация о сотруднике'), 60)
  const first = extra.shift()
  head(first ? pair(first.label, tr('Имя и фамилия сотрудника')) : [{ label: tr('Имя и фамилия сотрудника'), w: CW }])
  const top = first ? [first.value, r.author?.full_name ?? ''] : [r.author?.full_name ?? '']
  const topLines = top.map((s) => wrap(s, 10, CW / top.length - 16, true))
  const topH = Math.max(...topLines.map((l) => l.length)) * 13 + 13
  topLines.forEach((lines, i) => {
    const w = CW / top.length
    box(X + i * w, y, w, topH)
    lines.forEach((l, k) => centered(l, X + i * w, w, y + 7 + k * 13, 10, { bold: true }))
  })
  y += topH
  // «Личный номер» слева, «Должность» справа — как на бланке; лишние поля идут следующими строками
  const rest = [...extra.splice(0, 1), { label: tr('Должность / отдел'), value: authorRole }, ...extra]
  for (let i = 0; i < rest.length; i += 2) {
    const row = rest.slice(i, i + 2).map((c) => wrap(`${c.label}: ${c.value}`, 9, (rest.length - i === 1 ? CW : half) - 14))
    let from = 0
    const total = Math.max(...row.map((l) => l.length))
    while (from < total) {
      ensure(22)
      const n = Math.max(1, Math.min(total - from, Math.floor((BOTTOM - y - 10) / 12)))
      row.forEach((lines, k) => lines.slice(from, from + n).forEach((l, m) => text(l, X + 6 + k * half, y + 6 + m * 12, 9)))
      y += n * 12 + 8
      from += n
    }
    rule(X, X + CW, y, GRID, 1)
  }

  // II и III: остаток дней
  const balance = (kind: LeaveKind, title: string) => {
    section(title, 65)
    const cols = [CW * 0.25, CW * 0.5, CW * 0.25]
    head([tr('Годовой лимит'), tr('Запрошено'), tr('Осталось дней')].map((label, i) => ({ label, w: cols[i] })))
    const left = leaveLeft(kind, leave, limits, used)
    ;[days(limits[kind]), days(leave[kind] ?? 0), days(left)].reduce((x, s, i) => {
      box(x, y, cols[i], 23, PALE)
      centered(s, x, cols[i], y + 6, 11, { bold: true, color: i === 2 ? (left < 0 ? RED : GREEN) : BLACK })
      return x + cols[i]
    }, X)
    y += 23
    const year = (leave.from ?? '').slice(0, 4)
    const note = used[kind] > 0 ? tr('Примечание: за {{year}} год уже согласовано дней: {{n}}. Осталось: годовой лимит − согласовано − запрошено.', { year, n: used[kind] }) : tr('Примечание: оставшиеся дни считаются автоматически: годовой лимит − запрошено.')
    for (const l of wrap(note, 8, CW - 12)) {
      text(l, X + 6, y + 5, 8, { color: NOTE })
      y += 10
    }
    y += 4
  }
  balance('paid', tr('II. Остаток дней оплачиваемого отпуска'))
  balance('unpaid', tr('III. Остаток дней отпуска без оплаты'))

  section(tr('IV. Период отпуска'), 45)
  head(pair(tr('Дата начала отпуска'), tr('Дата окончания отпуска')))
  for (const [i, s] of [leave.from, leave.to].entries()) {
    box(X + i * half, y, half, 24)
    centered(dateOf(s), X + i * half, half, y + 7, 10, { bold: true })
  }
  y += 24

  section(tr('V. Заявление сотрудника'), 82)
  text(fit(tr('Прошу подтвердить отпуск за указанный период.'), 9, CW - 12), X + 6, y, 9)
  y += 15
  head(pair(tr('Подпись сотрудника'), tr('Дата')))
  box(X, y, half, 42)
  box(X + half, y, half, 42)
  // подпись ставят от руки, а кто и когда подал заявление — известно
  if (sent) {
    centered(tr('Подано в CONMAX: {{name}}', { name: r.author?.full_name ?? '' }), X, half, y + 31, 7, { color: NOTE })
    centered(dateOf(sent), X + half, half, y + 16, 10)
  }
  y += 42

  const reason = rejected?.note ? wrap(`${tr('Причина')}: ${rejected.note}`, 9, CW - 12) : []
  section(tr('VI. Решение руководителя / HR'), 85 + Math.min(reason.length, 40) * 12)
  head(pair(tr('Решение'), tr('Ответственное лицо')))
  box(X, y, half, 42)
  box(X + half, y, half, 42)
  let x = X + 6
  for (const [label, on] of [[tr('Подтверждено'), !!approved], [tr('Отказано'), !!rejected]] as const) {
    page.drawRectangle({ x, y: H - y - 17, width: 9, height: 9, borderColor: color(INK), borderWidth: 1 })
    if (on) {
      page.drawLine({ start: { x: x + 1.8, y: H - y - 13 }, end: { x: x + 3.8, y: H - y - 15.2 }, thickness: 1.5, color: color(INK) })
      page.drawLine({ start: { x: x + 3.8, y: H - y - 15.2 }, end: { x: x + 7.6, y: H - y - 9.8 }, thickness: 1.5, color: color(INK) })
    }
    text(label, x + 14, y + 8.5, 9, { bold: on })
    x += 30 + widthOf(label, 9, on)
  }
  text(`${tr('Дата')}: ${decision ? dateOf(decision.created_at) : BLANK_DATE}`, X + 6, y + 25, 9)
  text(fit(`${tr('Имя, фамилия')}: ${decision?.actor?.full_name ?? '__________________'}`, 9, half - 12), X + half + 6, y + 8.5, 9)
  text(`${tr('Подпись')}: ____________________`, X + half + 6, y + 25, 9)
  y += 42
  if (reason.length) y += 6
  for (const l of reason) {
    ensure(14)
    text(l, X + 6, y, 9)
    y += 12
  }
  ensure(24)
  y += 8
  text(fit(tr('Примечание: число дней отпуска проверяет административный отдел.'), 8, CW - 12), X + 6, y, 8, { color: NOTE })
  y += 18
  finish(y)

  await drawPhotos(photos, {
    x: X,
    w: CW,
    bottom: BOTTOM,
    newPage: (first) => {
      page = pdf.addPage([W, H])
      if (first) text(tr('Фото'), X, TOP, 11, { bold: true })
      return { page, top: first ? TOP + 22 : TOP }
    },
  })

  return new Blob([(await pdf.save()) as BlobPart], { type: 'application/pdf' })
}
