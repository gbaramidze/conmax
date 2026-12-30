// Текст файла: PDF с текстовым слоем, Word (.docx), Excel (.xlsx), TXT/CSV/MD/JSON/XML/HTML. Сканы и DWG не читаются.
// Общий для воркера документов (extract-texts) и помощника (вложения писем).
import { Buffer } from 'node:buffer'
import mammoth from 'npm:mammoth@1.8.0'
import { extractText, getDocumentProxy } from 'npm:unpdf@0.12.1'
import * as XLSX from 'npm:xlsx@0.18.5'

export const extension = (name: string) => (/\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1] ?? '').toLowerCase()

/** Текст в UTF-8, а если много «�» — в windows-1251 (старые txt/csv из Excel). */
function decodeText(bytes: Uint8Array): string {
  const utf8 = new TextDecoder('utf-8').decode(bytes)
  const bad = (utf8.match(/�/g) ?? []).length
  return bad > Math.max(3, utf8.length / 200) ? new TextDecoder('windows-1251').decode(bytes) : utf8
}

export async function extract(bytes: Uint8Array, name: string): Promise<{ method: string; text: string }> {
  switch (extension(name)) {
    case 'pdf': {
      const pdf = await getDocumentProxy(new Uint8Array(bytes))
      const { text } = await extractText(pdf, { mergePages: true })
      return { method: 'pdf', text: Array.isArray(text) ? text.join('\n') : text }
    }
    case 'docx': {
      const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) })
      return { method: 'docx', text: value }
    }
    case 'xlsx':
    case 'xlsm': {
      const wb = XLSX.read(bytes, { type: 'array' })
      const parts = wb.SheetNames.map((s) => `${s}\n${XLSX.utils.sheet_to_csv(wb.Sheets[s], { FS: ' | ', blankrows: false })}`)
      return { method: 'xlsx', text: parts.join('\n\n') }
    }
    case 'html':
    case 'htm': {
      const html = decodeText(bytes)
      return { method: 'html', text: html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ') }
    }
    default:
      return { method: 'text', text: decodeText(bytes) }
  }
}

/** По страницам: у PDF сохраняются страницы и строки, чтобы назвать страницу; у остальных — один текст */
export async function extractPages(bytes: Uint8Array, name: string): Promise<{ paged: boolean; pages: string[] }> {
  if (extension(name) !== 'pdf') return { paged: false, pages: [(await extract(bytes, name)).text] }
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: false })
  return { paged: true, pages: Array.isArray(text) ? text : [text] }
}
