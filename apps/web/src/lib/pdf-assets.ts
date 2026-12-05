/**
 * Файлы pdf.js, которые он догружает сам: шрифты, кодировки, декодеры картинок (JBIG2 — сканы чертежей,
 * JPEG 2000) и цветовой профиль для CMYK. Лежат в `public/pdfjs/` — копии из `pdfjs-dist` (`standard_fonts`, `cmaps`,
 * `wasm`, `iccs`); при обновлении pdfjs-dist их нужно скопировать заново. Без `wasmUrl` картинки JBIG2 молча
 * пропускаются («JBig2 failed to initialize»).
 */
export const PDF_ASSETS = {
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  cMapUrl: '/pdfjs/cmaps/',
  cMapPacked: true,
  wasmUrl: '/pdfjs/wasm/',
  iccUrl: '/pdfjs/iccs/',
} as const
