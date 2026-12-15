import { FORM_STATUSES, type FormRecord } from '@/features/forms/api'
import { visibleFields } from '@/features/forms/answers'
import type { FormField } from '@/features/forms/schema'
import { currentLocale } from '@/lib/i18n'
import { BOTTOM, CONTENT_W, createPdfKit, INK, LINE, MARGIN, MUTED, PAGE_H, PAGE_W, SOFT, type Rgb } from '@/lib/pdf-kit'
import { tr, trData } from '@/lib/tr'

/** Заполненная форма на A4: шапка с номером, ответы, вложения, получатели, место для подписей. Можно распечатать и повесить на этаже. */
export async function buildFormPdf(input: { record: FormRecord; projectName: string; projectCode: string; text: (f: FormField, v: unknown) => string; recipients: string[] }): Promise<Blob> {
  const { record: r } = input
  const { pdf, toRuns, widthOf, wrap, color } = await createPdfKit()
  let page = pdf.addPage([PAGE_W, PAGE_H])
  const pages = [page]
  let y = MARGIN
  const ensure = (h: number) => {
    if (y + h <= BOTTOM) return
    page = pdf.addPage([PAGE_W, PAGE_H])
    pages.push(page)
    y = MARGIN
  }
  const text = (s: string, x: number, top: number, size: number, o: { bold?: boolean; color?: Rgb } = {}) => {
    let cx = x
    for (const run of toRuns(s, !!o.bold)) {
      page.drawText(run.text, { x: cx, y: PAGE_H - top - size * 0.8, size, font: run.font, color: color(o.color ?? INK) })
      cx += run.font.widthOfTextAtSize(run.text, size)
    }
  }
  const rule = (top: number, x = MARGIN, w = CONTENT_W, c: Rgb = LINE) => page.drawLine({ start: { x, y: PAGE_H - top }, end: { x: x + w, y: PAGE_H - top }, thickness: 0.7, color: color(c) })
  const block = (label: string, value: string, size = 10) => {
    const lines = wrap(value, size, CONTENT_W)
    ensure(13 + size * 1.4)
    text(label, MARGIN, y, 8, { color: MUTED })
    y += 12
    for (const ln of lines) {
      ensure(size * 1.4)
      text(ln, MARGIN, y, size)
      y += size * 1.4
    }
    y += 7
  }
  const heading = (s: string) => {
    ensure(50)
    y += 4
    rule(y)
    y += 9
    for (const ln of wrap(s, 11, CONTENT_W, true)) {
      text(ln, MARGIN, y, 11, { bold: true })
      y += 15
    }
    y += 4
  }

  const dateFmt = new Intl.DateTimeFormat(currentLocale(), { day: 'numeric', month: 'long', year: 'numeric' })
  const status = FORM_STATUSES[r.status]
  text(`${input.projectName}  ·  ${input.projectCode}`, MARGIN, y, 9, { color: MUTED })
  text(status, PAGE_W - MARGIN - widthOf(status, 9, true), y, 9, { bold: true })
  y += 18
  for (const ln of wrap(`${trData(r.template_name)}  ${r.key ?? ''}`, 17, CONTENT_W, true)) {
    text(ln, MARGIN, y, 17, { bold: true })
    y += 23
  }
  for (const ln of wrap(r.title, 12, CONTENT_W)) {
    text(ln, MARGIN, y, 12)
    y += 17
  }
  const meta = [r.author?.full_name, dateFmt.format(new Date(r.issued_at ?? r.created_at))].filter(Boolean).join('  ·  ')
  text(meta, MARGIN, y + 2, 9, { color: MUTED })
  y += 18
  rule(y, MARGIN, CONTENT_W, INK)
  y += 12

  // позиция бюджета в PDF не идёт: его печатают и вешают на этаж, отдают подрядчику
  const schema = { ...r.schema, fields: r.schema.fields.filter((f) => f.type !== 'budget') }
  for (const f of visibleFields(schema, r.data, input.text)) {
    if (f.type === 'section') heading(trData(f.label))
    else if (f.type === 'table') {
      const cols = f.columns ?? []
      const w = CONTENT_W / Math.max(1, cols.length)
      const row = (cells: string[], head: boolean) => {
        const lines = cells.map((c) => wrap(c, 9, w - 10, head))
        const h = Math.max(...lines.map((l) => l.length)) * 12.5 + 7
        ensure(h)
        if (head) page.drawRectangle({ x: MARGIN, y: PAGE_H - y - h, width: CONTENT_W, height: h, color: color(SOFT) })
        lines.forEach((l, k) => l.forEach((ln, i) => text(ln, MARGIN + k * w + 5, y + 4 + i * 12.5, 9, { bold: head })))
        y += h
        rule(y)
      }
      ensure(60)
      text(trData(f.label), MARGIN, y, 8, { color: MUTED })
      y += 13
      row(cols.map((c) => trData(c.label)), true)
      for (const cells of r.data[f.id] as string[][]) row(cols.map((_, k) => cells[k] ?? ''), false)
      y += 10
    } else block(trData(f.label), input.text(f, r.data[f.id]), f.type === 'textarea' ? 11 : 10)
  }
  if (r.files.length) block(tr('Вложения'), r.files.map((f) => f.name).join('\n'))
  if (input.recipients.length) block(tr('Получатели'), input.recipients.join(', '))

  // подписи от руки — для бумажной копии на этаже
  ensure(70)
  y += 34
  const half = CONTENT_W / 2 - 12
  ;[tr('Выдал: подпись, дата'), tr('Получил: подпись, дата')].forEach((s, i) => {
    const x = MARGIN + i * (half + 24)
    rule(y, x, half, INK)
    text(s, x, y + 4, 8, { color: MUTED })
  })

  pages.forEach((p, i) => {
    page = p
    const right = `${i + 1} / ${pages.length}`
    text(`${r.key ?? ''}  ·  ${input.projectCode}`, MARGIN, PAGE_H - 34, 8, { color: MUTED })
    text(right, PAGE_W - MARGIN - widthOf(right, 8), PAGE_H - 34, 8, { color: MUTED })
  })
  return new Blob([(await pdf.save()) as BlobPart], { type: 'application/pdf' })
}
