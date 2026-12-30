// Воркер чтения документов: забирает файлы из очереди (claim_file_texts), достаёт текст и сохраняет (finish_file_text).
// Форматы: PDF с текстовым слоем, Word (.docx), Excel (.xlsx), TXT/CSV/MD/JSON/XML/HTML. Сканы и DWG пока не читаются.
// Вызывается из БД (pg_cron → pg_net) с секретом в заголовке x-worker-secret.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { inBackground } from '../_shared/background.ts'
import { extract } from '../_shared/file-text.ts'

const SECRET = Deno.env.get('EMAIL_WORKER_SECRET') ?? 'dev-worker-secret'

interface Job {
  file_id: string
  storage_key: string
  name: string
  mime: string
  size: number
}

Deno.serve(async (req) => {
  if (req.headers.get('x-worker-secret') !== SECRET) return new Response('forbidden', { status: 403 })

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })
  const { data, error } = await supabase.rpc('claim_file_texts', { p_limit: 4 })
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 })

  const jobs = (data ?? []) as Job[]
  if (jobs.length === 0) return Response.json({ done: 0, failed: 0 })
  // разбор файлов долгий — в фоне, чтобы не задерживать другие запросы базы (push) в pg_net
  return inBackground('extract-texts', async () => {
  let done = 0
  let failed = 0
  for (const job of jobs) {
    try {
      const { data: blob, error: downloadError } = await supabase.storage.from('files').download(job.storage_key)
      if (downloadError || !blob) throw new Error(downloadError?.message ?? 'файл не найден в хранилище')
      const { method, text } = await extract(new Uint8Array(await blob.arrayBuffer()), job.name)
      await supabase.rpc('finish_file_text', { p_file: job.file_id, p_status: 'done', p_method: method, p_text: text.replace(/\u0000/g, '') })
      done++
    } catch (e) {
      await supabase.rpc('finish_file_text', { p_file: job.file_id, p_status: 'failed', p_error: String(e instanceof Error ? e.message : e) })
      failed++
    }
  }
  return { done, failed }
  })
})
