import { AcApDocManager, AcApI18n, AcApSettingManager, AcEdOpenMode } from '@mlightcad/cad-simple-viewer'
import { AcDbDatabaseConverterManager, AcDbFileType } from '@mlightcad/data-model'
import { AcDbLibreDwgConverter } from '@mlightcad/libredwg-converter'
import { FontManager } from '@mlightcad/mtext-renderer'
import { AcTrMTextRenderer } from '@mlightcad/three-renderer'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { FILES_BUCKET, formatBytes } from '@/features/activity/api'
import { supabase } from '@/lib/supabase'
import { tr } from '@/lib/tr'

// Рабочие потоки, модуль чтения DWG и шрифты отдаёт плагин cadAssets из vite.config.ts; наружу ничего не запрашивается
const BASE = new URL('/cad/', window.location.origin).href
const WORKERS = {
  dwgParser: `${BASE}libredwg-parser-worker.js`,
  mtextRender: `${BASE}mtext-renderer-worker.js`,
}
/** Шрифты по порядку: чего нет в первом (грузинский), берётся из второго. */
const FONTS = ['liberationsans', 'notosansgeorgian']
/** Кнопки просмотрщика, которых нет ни на компьютере, ни на телефоне. */
const HIDDEN_TOOLS = ['open', 'export', 'annotation', 'locale', 'settings']
/** Большой чертёж читается дольше обычных 30 секунд. */
const PARSE_TIMEOUT_MS = 180_000
/** Больше — только по кнопке: чтение файла на 58 МБ заняло 3,5 ГБ памяти, вкладка может зависнуть. */
const BIG_BYTES = 30 * 1024 * 1024

let prepared = false
function prepare() {
  if (prepared) return
  prepared = true
  AcDbDatabaseConverterManager.instance.register(
    AcDbFileType.DWG,
    new AcDbLibreDwgConverter({ convertByEntityType: false, useWorker: true, parserWorkerUrl: WORKERS.dwgParser, timeout: PARSE_TIMEOUT_MS }),
  )
  // Только просмотр: без панели правки (отмена, удаление, вырезание) и командной строки
  AcApSettingManager.instance.set('isShowShortCutToolbar', false, { persist: false })
  AcApSettingManager.instance.set('isShowCommandLine', false, { persist: false })
  // Русского и грузинского в просмотрщике нет: свои подписи кладём поверх английских
  AcApI18n.mergeLocaleMessage('en', {
    simpleUi: {
      toolbar: {
        select: tr('Выбор'),
        pan: tr('Перемещение'),
        zoom: tr('Масштаб'),
        zoomExtent: tr('Весь чертёж'),
        zoomSmartExtents: tr('По содержимому'),
        zoomWindow: tr('Рамкой'),
        zoomSaved: tr('Сохранённый вид'),
        zoomOriginal: tr('Сохранённый вид'),
        layer: tr('Слои'),
        layerShort: tr('Слои'),
        find: tr('Найти'),
        layout: tr('Листы'),
        measure: tr('Измерить'),
        measureDistance: tr('Расстояние'),
        measureContinuous: tr('Цепочка'),
        measureAngle: tr('Угол'),
        measureArea: tr('Площадь'),
        measureArc: tr('Дуга'),
        measurePoint: tr('Координаты'),
        showMeasurements: tr('Показать'),
        hideMeasurements: tr('Скрыть'),
        clearMeasurements: tr('Очистить'),
        measurementPanel: tr('Результаты'),
        switchBg: tr('Фон'),
        readingMode: tr('Чтение'),
        collapse: tr('Свернуть'),
        expand: tr('Развернуть'),
        moreOverflow: tr('Ещё'),
      },
      layerManager: {
        title: tr('Слои'),
        name: tr('Название'),
        color: tr('Цвет'),
        searchPlaceholder: tr('Найти слой'),
      },
    },
  })
}

// Просмотрщик в странице один (singleton), а закрывается он не сразу: открытия и закрытия идут строго по очереди,
// иначе быстрый переход между чертежами отдаст новому экрану просмотрщик, который уже закрывается
let queue: Promise<unknown> = Promise.resolve()
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job)
  queue = next.catch(() => {})
  return next
}

async function openDrawing(host: HTMLElement, storageKey: string, name: string, cancelled: () => boolean, onStart: () => void) {
  if (!(await AcApDocManager.checkWebworkerReadiness(WORKERS))) throw new Error('workers_missing')
  const { data, error } = await supabase.storage.from(FILES_BUCKET).download(storageKey)
  if (error) throw error
  const content = await data.arrayBuffer()
  if (cancelled()) return
  prepare()
  const manager = AcApDocManager.createInstance({
    container: host,
    autoResize: true,
    baseUrl: BASE,
    webworkerFileUrls: WORKERS,
    builtinOpenFileDialog: false,
    disableExport: true,
    // Пометки просмотрщика нигде не сохраняются, поэтому их нет: замечания остаются на PDF-печати
    // Общий список на телефон не действует: у его панели свои настройки
    simpleUi: { toolbar: { excludeItems: HIDDEN_TOOLS }, layouts: { phone: { toolbar: { excludeItems: HIDDEN_TOOLS } } } },
  })
  if (!manager) throw new Error('no_manager')
  FontManager.instance.setDefaultFonts(FONTS)
  await AcTrMTextRenderer.getInstance().setDefaultFonts(FONTS)
  // Дальше ход показывает сам просмотрщик
  onStart()
  const ok = await manager.openDocument(name, content, { mode: AcEdOpenMode.Read })
  if (!ok) throw new Error('open_failed')
}

/**
 * Просмотр DWG и DXF прямо в браузере (cad-viewer, чтение DWG — LibreDWG): файл не уходит ни в какой внешний сервис.
 * Проба: включается `VITE_DWG_VIEWER=cad`. Часть объектов может не показаться, поэтому над чертежом есть предупреждение.
 */
export function CadViewer({ storageKey, name, size }: { storageKey: string; name: string; size: number }) {
  const [confirmed, setConfirmed] = useState<string | null>(null)
  if (size > BIG_BYTES && confirmed !== storageKey) {
    return (
      <div className="flex size-full min-h-72 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
        <AlertTriangle className="size-5" aria-hidden />
        <span className="max-w-md">
          {tr('Большой чертёж ({{size}}): в браузере он может открываться несколько минут и занять всю память, вкладка может зависнуть. Надёжнее скачать его и открыть в AutoCAD.', { size: formatBytes(size) })}
        </span>
        <Button variant="outline" size="sm" onClick={() => setConfirmed(storageKey)}>
          {tr('Всё равно открыть')}
        </Button>
      </div>
    )
  }
  return <CadCanvas storageKey={storageKey} name={name} />
}

function CadCanvas({ storageKey, name }: { storageKey: string; name: string }) {
  const host = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'opening' | 'ready' | 'failed'>('loading')

  useEffect(() => {
    const parent = host.current
    if (!parent) return
    let cancelled = false
    setState('loading')
    // Каждому открытию — свой элемент: просмотрщик кладёт в него холст и панели и забирает их при закрытии
    const el = document.createElement('div')
    el.className = 'absolute inset-0'
    parent.appendChild(el)
    void enqueue(async () => {
      if (cancelled) return
      try {
        await openDrawing(el, storageKey, name, () => cancelled, () => !cancelled && setState('opening'))
        if (!cancelled) setState('ready')
      } catch (e) {
        console.error('[cad-viewer]', e)
        if (!cancelled) setState('failed')
      }
    })
    return () => {
      cancelled = true
      void enqueue(async () => {
        try {
          await AcApDocManager.tryGetInstance()?.destroy()
        } finally {
          el.remove()
        }
      })
    }
  }, [storageKey, name])

  return (
    <div className="flex size-full min-h-72 flex-col">
      <p className="flex items-center gap-2 border-b bg-amber-500/10 px-3 py-1.5 text-xs">
        <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
        <span className="max-md:hidden">{tr('Пробный просмотр: вид может отличаться от AutoCAD, часть объектов может не показаться. Для работ сверяйтесь с PDF или исходным файлом.')}</span>
        <span className="md:hidden">{tr('Вид неточный: сверяйтесь с PDF или исходным файлом.')}</span>
      </p>
      <div className="relative isolate min-h-0 flex-1 overflow-hidden" data-cad-state={state}>
        <div ref={host} className="absolute inset-0" />
        {(state === 'loading' || state === 'failed') && (
          <div role="status" className={`absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground ${state === 'failed' ? 'bg-card' : 'pointer-events-none'}`}>
            {state === 'loading' ? (
              <>
                <Loader2 className="size-5 animate-spin" aria-hidden />
                {tr('Открываем чертёж…')}
              </>
            ) : (
              <>
                <AlertTriangle className="size-5" aria-hidden />
                <span className="max-w-md">{tr('Этот чертёж не удалось открыть в браузере. Скачайте его и откройте в AutoCAD.')}</span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
