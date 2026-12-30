// Общие кирпичики для PDF, собираемых в браузере (pdf-lib): шрифты с кириллицей и грузинским, перенос строк, картинки в JPEG.
// Библиотека и шрифты подгружаются только при выгрузке, поэтому в основной бандл не попадают.
import type { PDFPage } from 'pdf-lib'
import { tr } from '@/lib/tr'

export type Rgb = [number, number, number]
export const rgb = (r: number, g: number, b: number): Rgb => [r / 255, g / 255, b / 255]

// A4 в пунктах
export const PAGE_W = 595.28
export const PAGE_H = 841.89
export const MARGIN = 40
export const CONTENT_W = PAGE_W - 2 * MARGIN
/** Ниже этой отметки (от верха) — колонтитул */
export const BOTTOM = PAGE_H - 46

export const INK = rgb(17, 24, 39)
export const MUTED = rgb(95, 99, 104)
export const LINE = rgb(205, 209, 204)
export const SOFT = rgb(242, 243, 241)

export interface Loaded {
  bytes: Uint8Array
  w: number
  h: number
}

/**
 * Скачивает картинку по адресу, уменьшает и перекодирует в JPEG на белом фоне; при ошибке — null (в PDF останется пустая рамка).
 * `maxBytes` — больше этого картинка весить не должна: не помещается — уменьшаем ещё.
 */
export async function loadJpeg(url: string, maxPx: number, maxBytes = Infinity): Promise<Loaded | null> {
  try {
    const blob = await (await fetch(url)).blob()
    const bmp = await createImageBitmap(blob)
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    let scale = Math.min(1, maxPx / Math.max(bmp.width, bmp.height))
    for (let attempt = 0; ; attempt++) {
      const w = Math.max(1, Math.round(bmp.width * scale))
      const h = Math.max(1, Math.round(bmp.height * scale))
      canvas.width = w
      canvas.height = h
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(bmp, 0, 0, w, h)
      const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
      if (out && out.size > maxBytes && attempt < 5) {
        scale *= Math.min(0.9, Math.sqrt(maxBytes / out.size))
        continue
      }
      bmp.close()
      return out ? { bytes: new Uint8Array(await out.arrayBuffer()), w, h } : null
    }
  } catch {
    return null
  }
}

/** Фото среди файлов. DWG тоже бывает с типом image/…, поэтому типы перечислены поимённо. */
export const isPhoto = (f: { name: string; mime: string }) =>
  /^image\/(jpe?g|png|webp|gif|bmp|avif|hei[cf])$/i.test(f.mime) || (!f.mime.startsWith('image/') && /\.(jpe?g|png|webp|gif|bmp|avif|hei[cf])$/i.test(f.name))

export interface PdfPhoto {
  caption: string
  img: Loaded | null
}

/** Столько места в PDF отдаём всем фото вместе: письмо принимает вложения до 3 МБ, и PDF должен в него проходить. */
const PHOTOS_MAX_BYTES = 2.4 * 1024 * 1024

/** Загружает фото из вложений для `drawPhotos`; остальные файлы пропускает. По три за раз, чтобы телефону хватило памяти. */
export async function loadPhotos(files: { name: string; mime: string; storage_key: string; caption?: string }[], urlOf: (storageKey: string) => Promise<string>): Promise<PdfPhoto[]> {
  const photos = files.filter(isPhoto)
  const out: PdfPhoto[] = []
  for (let i = 0; i < photos.length; i += 3) {
    const part = photos.slice(i, i + 3).map(async (f) => ({
      caption: f.caption ?? f.name,
      img: await urlOf(f.storage_key).then((url) => loadJpeg(url, 1600, PHOTOS_MAX_BYTES / photos.length), () => null),
    }))
    out.push(...(await Promise.all(part)))
  }
  return out
}

/**
 * Документ с четырьмя наборами шрифта (Noto Sans: латиница, кириллица, расширенная латиница — в ней знак ₾ и турецкие буквы; Noto Sans Georgian)
 * в обычном и жирном начертании.
 * Для каждого символа берётся первый шрифт, где он есть; символ, которого нет нигде, пропускается.
 */
export async function createPdfKit() {
  const [{ PDFDocument, rgb: pdfRgb }, fontkitMod, ...fontUrls] = await Promise.all([
    import('pdf-lib'),
    import('@pdf-lib/fontkit'),
    import('@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff?url'),
    import('@fontsource/noto-sans/files/noto-sans-cyrillic-400-normal.woff?url'),
    import('@fontsource/noto-sans-georgian/files/noto-sans-georgian-georgian-400-normal.woff?url'),
    import('@fontsource/noto-sans/files/noto-sans-latin-ext-400-normal.woff?url'),
    import('@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff?url'),
    import('@fontsource/noto-sans/files/noto-sans-cyrillic-700-normal.woff?url'),
    import('@fontsource/noto-sans-georgian/files/noto-sans-georgian-georgian-700-normal.woff?url'),
    import('@fontsource/noto-sans/files/noto-sans-latin-ext-700-normal.woff?url'),
  ])
  const fontBytes = await Promise.all(fontUrls.map(async (m) => new Uint8Array(await (await fetch(m.default)).arrayBuffer())))
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkitMod.default)
  const embedded = await Promise.all(fontBytes.map((b) => pdf.embedFont(b, { subset: true })))
  const fonts = {
    regular: embedded.slice(0, 4).map((font) => ({ font, chars: new Set(font.getCharacterSet()) })),
    bold: embedded.slice(4).map((font) => ({ font, chars: new Set(font.getCharacterSet()) })),
  }

  type Run = { text: string; font: (typeof fonts.regular)[number]['font'] }
  const toRuns = (text: string, bold: boolean): Run[] => {
    const set = bold ? fonts.bold : fonts.regular
    const runs: Run[] = []
    for (const ch of text.replace(/[ \t\r\f\v]+/g, ' ')) {
      if (ch === '\n') continue
      const cp = ch.codePointAt(0)!
      const f = set.find((x) => x.chars.has(cp))
      if (!f) continue
      const last = runs[runs.length - 1]
      if (last && last.font === f.font) last.text += ch
      else runs.push({ text: ch, font: f.font })
    }
    return runs
  }
  const widthOf = (text: string, size: number, bold = false) => toRuns(text, bold).reduce((s, run) => s + run.font.widthOfTextAtSize(run.text, size), 0)

  /** Разбивает текст по строкам с учётом ширины; абзацы (\n) сохраняются, слишком длинные слова режутся. */
  const wrap = (text: string, size: number, maxW: number, bold = false): string[] => {
    const lines: string[] = []
    for (const para of text.split('\n')) {
      let line = ''
      for (const word of para.split(' ').filter(Boolean)) {
        const test = line ? `${line} ${word}` : word
        if (widthOf(test, size, bold) <= maxW) {
          line = test
          continue
        }
        if (line) lines.push(line)
        line = ''
        let rest = word
        while (widthOf(rest, size, bold) > maxW && rest.length > 1) {
          let n = rest.length - 1
          while (n > 1 && widthOf(rest.slice(0, n), size, bold) > maxW) n--
          lines.push(rest.slice(0, n))
          rest = rest.slice(n)
        }
        line = rest
      }
      lines.push(line)
    }
    return lines.length > 0 ? lines : ['']
  }

  /** Обрезает строку многоточием, чтобы она влезла в ширину. */
  const fit = (text: string, size: number, maxW: number, bold = false): string => {
    if (widthOf(text, size, bold) <= maxW) return text
    let n = text.length
    while (n > 1 && widthOf(`${text.slice(0, n)}…`, size, bold) > maxW) n--
    return `${text.slice(0, n)}…`
  }

  const color = (c: Rgb) => pdfRgb(c[0], c[1], c[2])

  /**
   * Фото с подписями: одно-два — во всю ширину, больше — в два столбца.
   * `newPage` открывает лист, рисует на нём свой заголовок и говорит, с какой отметки (от верха) начинать.
   */
  const drawPhotos = async (photos: PdfPhoto[], o: { x: number; w: number; bottom: number; newPage: (first: boolean) => { page: PDFPage; top: number } }) => {
    if (photos.length === 0) return
    const GAP = 12
    const CAPTION = 16
    const cols = photos.length > 2 ? 2 : 1
    const w = (o.w - (cols - 1) * GAP) / cols
    let { page, top: y } = o.newPage(true)
    const perPage = photos.length === 1 ? 1 : cols === 1 ? 2 : 3
    const maxH = (o.bottom - y - (perPage - 1) * GAP) / perPage - CAPTION
    const label = (s: string, x: number, top: number, size: number) => {
      let cx = x
      for (const run of toRuns(s, false)) {
        page.drawText(run.text, { x: cx, y: page.getHeight() - top - size * 0.8, size, font: run.font, color: color(MUTED) })
        cx += run.font.widthOfTextAtSize(run.text, size)
      }
    }
    for (let i = 0; i < photos.length; i += cols) {
      const row = photos.slice(i, i + cols)
      // высота ряда — по самому высокому фото, но не больше своей доли листа
      const h = Math.min(maxH, Math.max(...row.map((p) => (p.img ? (w * p.img.h) / p.img.w : 60))))
      // полпункта запаса: ряды ровно в долю листа не должны уходить на следующий из-за округления
      if (y + h + CAPTION > o.bottom + 0.5) ({ page, top: y } = o.newPage(false))
      for (const [k, p] of row.entries()) {
        const x = o.x + k * (w + GAP)
        page.drawRectangle({ x, y: page.getHeight() - y - h, width: w, height: h, color: color(SOFT), borderColor: color(LINE), borderWidth: 0.7 })
        if (p.img) {
          const scale = Math.min(w / p.img.w, h / p.img.h)
          const dw = p.img.w * scale
          const dh = p.img.h * scale
          page.drawImage(await pdf.embedJpg(p.img.bytes), { x: x + (w - dw) / 2, y: page.getHeight() - y - h + (h - dh) / 2, width: dw, height: dh })
        } else label(fit(tr('Фото не открылось. Файл есть в CONMAX.'), 9, w - 16), x + 8, y + h / 2 - 5, 9)
        label(fit(p.caption, 8, w), x, y + h + 4, 8)
      }
      y += h + CAPTION + GAP
    }
  }
  return { pdf, toRuns, widthOf, wrap, fit, color, drawPhotos }
}
