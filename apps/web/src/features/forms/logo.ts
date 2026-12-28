/** Сколько символов логотипа помещается в форму — столько же пропускает база (`private.form_schema_check`). */
const MAX = 120_000

/** Картинка → маленький логотип, который хранится прямо в форме. PNG сохраняет прозрачность; тяжёлый — в JPEG на белом. */
export async function readLogo(file: File): Promise<string> {
  const bmp = await createImageBitmap(file)
  for (const width of [600, 400, 250]) {
    const scale = Math.min(1, width / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bmp.width * scale))
    canvas.height = Math.max(1, Math.round(bmp.height * scale))
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const png = canvas.toDataURL('image/png')
    if (png.length <= MAX) return png
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const jpeg = canvas.toDataURL('image/jpeg', 0.85)
    if (jpeg.length <= MAX) return jpeg
  }
  throw new Error('logo_too_big')
}
