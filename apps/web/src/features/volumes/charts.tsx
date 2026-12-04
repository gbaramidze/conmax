import { tr } from '@/lib/tr'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { formatQty } from '@/features/volumes/api'
import { GREEN, heatStyle } from '@/features/volumes/colors'
import { fmtDate, type FloorGroup, type Group, type HistoryPoint, type VolumeStats, type WorkGroup } from '@/features/volumes/stats'

const pct = (v: number) => `${Math.round(v)}%`

// ---------------------------------------------------------------------------
// Подсказка при наведении: одна на график, следует за курсором
// ---------------------------------------------------------------------------
function useTip(box: RefObject<HTMLDivElement | null>) {
  const [tip, setTip] = useState<{ x: number; y: number; flip: boolean; content: ReactNode } | null>(null)
  const show = (e: MouseEvent, content: ReactNode) => {
    const el = box.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const x = e.clientX - r.left
    setTip({ x, y: e.clientY - r.top, flip: x > el.clientWidth - 220, content })
  }
  const layer = tip ? (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-20 max-w-64 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
      style={{ left: tip.x + 12, top: tip.y + 12, transform: tip.flip ? 'translateX(calc(-100% - 24px))' : undefined }}
    >
      {tip.content}
    </div>
  ) : null
  return { show, hide: () => setTip(null), layer }
}

function Track({ value, height = 'h-3', color = GREEN.bar }: { value: number; height?: string; color?: string }) {
  return (
    <div className={`relative w-full overflow-hidden rounded-full bg-muted ${height}`}>
      <div className="h-full rounded-r-full" style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: color }} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Состояние позиций: готово / в работе / не начато — кольцо (части одного целого) с подписями
// ---------------------------------------------------------------------------
const RING = { size: 112, r: 44, w: 16, gap: 2.5 }

export function StatusRing({ s }: { s: VolumeStats }) {
  const box = useRef<HTMLDivElement>(null)
  const t = useTip(box)
  const [hover, setHover] = useState<string | null>(null)
  const total = Math.max(1, s.total)
  const parts = [
    { key: 'done', label: tr('Готово'), n: s.done, color: GREEN.done },
    { key: 'started', label: tr('В работе'), n: s.started, color: GREEN.progress },
    { key: 'none', label: tr('Не начато'), n: s.notStarted, color: 'var(--muted)' },
  ]
  const shown = parts.filter((p) => p.n > 0)
  const C = 2 * Math.PI * RING.r
  const gap = shown.length > 1 ? RING.gap : 0
  let offset = 0
  const c = RING.size / 2
  return (
    <div ref={box} className="relative flex items-center gap-4" onMouseLeave={() => { t.hide(); setHover(null) }}>
      <svg
        width={RING.size}
        height={RING.size}
        viewBox={`0 0 ${RING.size} ${RING.size}`}
        className="shrink-0"
        role="img"
        aria-label={parts.map((p) => `${p.label}: ${p.n}`).join(', ')}
      >
        <g transform={`rotate(-90 ${c} ${c})`}>
          {shown.map((p) => {
            const len = (p.n / total) * C
            const dash = Math.max(0.5, len - gap)
            const el = (
              <circle
                key={p.key}
                cx={c}
                cy={c}
                r={RING.r}
                fill="none"
                stroke={p.color}
                strokeWidth={hover === p.key ? RING.w + 4 : RING.w}
                strokeDasharray={`${dash} ${C - dash}`}
                strokeDashoffset={-offset}
                className={p.key === 'none' ? 'stroke-muted' : undefined}
                style={{ transition: 'stroke-width 120ms ease-out' }}
                onMouseMove={(e) => {
                  setHover(p.key)
                  t.show(e, `${p.label}: ${p.n} ${tr('из')} ${s.total} (${pct((p.n / total) * 100)})`)
                }}
              />
            )
            offset += len
            return el
          })}
        </g>
        <text x={c} y={c - 2} textAnchor="middle" className="fill-foreground text-lg font-semibold tabular-nums">
          {s.total}
        </text>
        <text x={c} y={c + 14} textAnchor="middle" className="fill-muted-foreground text-[10px]">
          {tr('позиций')}
        </text>
      </svg>
      <ul className="flex min-w-0 flex-col gap-1.5 text-xs">
        {parts.map((p) => (
          <li
            key={p.key}
            className={`grid grid-cols-[0.625rem_minmax(0,1fr)_auto] items-center gap-x-1.5 rounded px-1 ${hover === p.key ? 'bg-muted' : ''}`}
            onMouseEnter={() => setHover(p.key)}
            onMouseLeave={() => setHover(null)}
          >
            <span className={`size-2.5 rounded-sm ${p.key === 'none' ? 'bg-muted ring-1 ring-border' : ''}`} style={p.key === 'none' ? undefined : { background: p.color }} aria-hidden />
            <span className="leading-tight text-muted-foreground">{p.label}</span>
            <span className="text-right tabular-nums">
              <span className="font-medium">{p.n}</span> <span className="text-muted-foreground">· {pct((p.n / total) * 100)}</span>
            </span>
          </li>
        ))}
      </ul>
      {t.layer}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Динамика: общий процент по датам факта (одна серия — без легенды)
// ---------------------------------------------------------------------------
const HW = 520
const HH = 220
const HP = { l: 40, r: 16, t: 14, b: 28 }

export function HistoryChart({ points }: { points: HistoryPoint[] }) {
  const box = useRef<HTMLDivElement>(null)
  const t = useTip(box)
  const [hover, setHover] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  if (points.length === 0) return <p className="text-sm text-muted-foreground">{tr('Факта ещё нет — график появится после первой сводки или обхода.')}</p>

  const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000
  const first = day(points[0].date)
  const last = day(points[points.length - 1].date)
  const span = Math.max(last - first, 1)
  const single = points.length === 1
  const x = (iso: string) => (single ? (HP.l + HW - HP.r) / 2 : HP.l + ((day(iso) - first) / span) * (HW - HP.l - HP.r))
  const y = (v: number) => HP.t + (1 - Math.min(100, v) / 100) * (HH - HP.t - HP.b)
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ')
  const area = `${line} L${x(points[points.length - 1].date).toFixed(1)},${y(0)} L${x(points[0].date).toFixed(1)},${y(0)} Z`
  const xTicks = single ? [points[0]] : [points[0], ...(points.length > 2 ? [points[Math.floor((points.length - 1) / 2)]] : []), points[points.length - 1]]

  const onMove = (e: MouseEvent<SVGSVGElement>) => {
    const r = svgRef.current?.getBoundingClientRect()
    if (!r) return
    const vx = ((e.clientX - r.left) / r.width) * HW
    let best = 0
    for (let i = 1; i < points.length; i++) if (Math.abs(x(points[i].date) - vx) < Math.abs(x(points[best].date) - vx)) best = i
    setHover(best)
    const p = points[best]
    const prev = points[best - 1]
    t.show(
      e,
      <>
        <div className="font-medium">{fmtDate(p.date)}</div>
        <div>
          {tr('Выполнено')}: <span className="font-medium tabular-nums">{pct(p.pct)}</span>
        </div>
        {prev && <div className="text-muted-foreground">{tr('+{{d}} п.п. к {{date}}', { d: (p.pct - prev.pct).toFixed(1).replace('.', ','), date: fmtDate(prev.date) })}</div>}
      </>,
    )
  }

  const lastP = points[points.length - 1]
  return (
    <div ref={box} className="relative flex flex-col gap-2">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${HW} ${HH}`}
        className="h-auto w-full"
        role="img"
        aria-label={tr('Динамика выполнения: {{list}}', { list: points.map((p) => `${fmtDate(p.date)} — ${pct(p.pct)}`).join('; ') })}
        onMouseMove={onMove}
        onMouseLeave={() => {
          setHover(null)
          t.hide()
        }}
      >
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={HP.l} x2={HW - HP.r} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={0.1} />
            <text x={HP.l - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="currentColor" fillOpacity={0.55}>
              {v}%
            </text>
          </g>
        ))}
        {!single && <path d={area} fill={GREEN.wash} />}
        {!single && <path d={line} fill="none" stroke={GREEN.bar} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
        {hover !== null && <line x1={x(points[hover].date)} x2={x(points[hover].date)} y1={HP.t} y2={y(0)} stroke="currentColor" strokeOpacity={0.3} />}
        {points.map((p, i) => (
          <circle key={p.date} cx={x(p.date)} cy={y(p.pct)} r={hover === i ? 5.5 : 4.5} fill={GREEN.bar} stroke="var(--card, #fff)" strokeWidth={2} />
        ))}
        <text x={x(lastP.date)} y={y(lastP.pct) - 10} textAnchor={single ? 'middle' : 'end'} fontSize={12} fontWeight={600} fill="currentColor">
          {pct(lastP.pct)}
        </text>
        {xTicks.map((p, i) => (
          <text key={p.date} x={x(p.date)} y={HH - 8} textAnchor={single ? 'middle' : i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'} fontSize={11} fill="currentColor" fillOpacity={0.55}>
            {fmtDate(p.date)}
          </text>
        ))}
      </svg>
      {single && <p className="text-xs text-muted-foreground">{tr('Пока одна точка — линия появится после следующей сводки или обхода.')}</p>}
      {t.layer}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Разделы: полосы с процентом; нажатие раскрывает виды работ раздела
// ---------------------------------------------------------------------------
export function SectionBars({ sections, works, onOpen }: { sections: Group[]; works: WorkGroup[]; onOpen: (section: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const t = useTip(box)
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div ref={box} className="relative" onMouseLeave={t.hide}>
      <ul className="flex flex-col">
        {sections.map((s) => {
          const isOpen = open === s.key
          const list = works.filter((w) => w.key.startsWith(`${s.key}|`))
          return (
            <li key={s.key} className="border-b last:border-b-0">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : s.key)}
                onMouseMove={(e) =>
                  t.show(
                    e,
                    <>
                      <div className="font-medium">{s.label}</div>
                      <div>{tr('Готово позиций: {{done}} из {{n}}, в работе: {{started}}', { done: s.done, n: s.n, started: s.started })}</div>
                      <div className="text-muted-foreground">{tr('Нажмите, чтобы увидеть виды работ')}</div>
                    </>,
                  )
                }
                className="grid w-full grid-cols-[1rem_minmax(0,1fr)_minmax(6rem,40%)_3rem] items-center gap-3 px-1 py-2 text-left text-sm hover:bg-muted/60"
              >
                {isOpen ? <ChevronDown className="size-4 text-muted-foreground" aria-hidden /> : <ChevronRight className="size-4 text-muted-foreground" aria-hidden />}
                <span className="truncate" title={s.label}>
                  {s.label}
                </span>
                <Track value={s.pct} />
                <span className="text-right font-medium tabular-nums">{pct(s.pct)}</span>
              </button>
              {isOpen && (
                <div className="flex flex-col gap-1 pb-3 pl-7 pr-1" onMouseMove={t.hide}>
                  <ul className="flex flex-col gap-1.5">
                    {list.map((w) => (
                      <li key={w.key} className="grid grid-cols-[minmax(0,1fr)_minmax(5rem,30%)_3rem] items-center gap-3 text-xs">
                        <span className="min-w-0">
                          <span className="block truncate" title={w.name}>
                            {w.name}
                          </span>
                          <span className="text-muted-foreground tabular-nums">
                            {formatQty(w.doneQty)} {tr('из')} {formatQty(w.plan)} {w.unit} · {tr('мест готово {{d}} из {{n}}', { d: w.placesDone, n: w.places })}
                          </span>
                        </span>
                        <Track value={w.pct} height="h-2" />
                        <span className="text-right tabular-nums">{pct(w.pct)}</span>
                      </li>
                    ))}
                  </ul>
                  <button type="button" onClick={() => onOpen(s.key)} className="mt-1 self-start text-xs font-medium underline underline-offset-4">
                    {tr('Открыть позиции раздела')}
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {t.layer}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Здание: этажи снизу вверх, у каждого — заполненность
// ---------------------------------------------------------------------------
export function BuildingChart({ floors, onOpen }: { floors: FloorGroup[]; onOpen: (path: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const t = useTip(box)
  const real = floors.filter((f) => !f.whole)
  const whole = floors.filter((f) => f.whole)
  const groups = [...new Set(real.map((f) => f.parent))]
  const tipOf = (f: FloorGroup) => (
    <>
      <div className="font-medium">{f.label}</div>
      <div>
        {tr('Выполнено')}: <span className="font-medium tabular-nums">{pct(f.pct)}</span>
      </div>
      <div className="text-muted-foreground">{tr('Готово позиций: {{done}} из {{n}}, в работе: {{started}}', { done: f.done, n: f.n, started: f.started })}</div>
    </>
  )
  const row = (f: FloorGroup) => (
    <button
      key={f.key}
      type="button"
      onClick={() => onOpen(f.path)}
      onMouseMove={(e) => t.show(e, tipOf(f))}
      className="grid w-full grid-cols-[3.5rem_minmax(0,1fr)_2.75rem] items-center gap-2 px-1 py-[1px] text-left text-xs hover:bg-muted/60"
      aria-label={`${f.label}: ${pct(f.pct)}`}
    >
      <span className="truncate text-right text-muted-foreground tabular-nums" title={f.label}>
        {f.local}
      </span>
      <span className="relative block h-3.5 overflow-hidden rounded-[3px] bg-muted">
        <span className="absolute inset-y-0 left-0" style={{ width: `${Math.min(100, f.pct)}%`, background: f.pct >= 99.5 ? GREEN.done : GREEN.bar }} />
      </span>
      <span className="text-right tabular-nums">{pct(f.pct)}</span>
    </button>
  )
  return (
    <div ref={box} className="relative flex flex-col gap-3" onMouseLeave={t.hide}>
      {groups.map((g) => (
        <div key={g} className="flex flex-col">
          {groups.length > 1 && <span className="mb-1 text-xs font-medium text-muted-foreground">{g}</span>}
          {/* крыша и стены — чтобы столбик читался как здание */}
          <div className="mx-auto h-2 w-[calc(100%-4rem)] rounded-t-md border-x border-t border-border" aria-hidden />
          <div className="flex flex-col-reverse border-x border-b border-border pb-1">{real.filter((f) => f.parent === g).map(row)}</div>
        </div>
      ))}
      {whole.length > 0 && (
        <div className="flex flex-col">
          <span className="mb-1 text-xs font-medium text-muted-foreground">{tr('Работы на всё здание')}</span>
          {whole.map(row)}
        </div>
      )}
      {t.layer}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Таблица «разделы × этажи»: цвет — процент, одна шкала зелёного
// ---------------------------------------------------------------------------
export function Heatmap({ s, onOpen }: { s: VolumeStats; onOpen: (f: { loc?: string; section?: string }) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const t = useTip(box)
  // этажи идут подряд по корпусам — над ними строка с кодом корпуса
  const spans: { parent: string; n: number }[] = []
  for (const f of s.floors) {
    const last = spans[spans.length - 1]
    if (last && last.parent === f.parent) last.n += 1
    else spans.push({ parent: f.parent, n: 1 })
  }
  return (
    <div ref={box} className="relative flex flex-col gap-2" onMouseLeave={t.hide}>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-max min-w-full border-collapse text-xs">
          <thead>
            {spans.length > 1 && (
              <tr className="bg-muted/50">
                <th className="sticky left-0 z-10 bg-muted px-2 pt-1.5" />
                {spans.map((g, i) => (
                  <th key={i} colSpan={g.n} className="border-l px-1 pt-1.5 text-center font-medium text-muted-foreground">
                    {g.parent === '~' ? '' : g.parent}
                  </th>
                ))}
              </tr>
            )}
            <tr className="bg-muted/50">
              <th className="sticky left-0 z-10 bg-muted px-2 py-1.5 text-left font-medium">{tr('Раздел')}</th>
              {s.floors.map((f) => (
                <th key={f.key} className="px-1 py-1.5 text-center font-medium" title={f.label}>
                  {f.whole ? '∑' : spans.length > 1 ? f.local : f.short}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.sections.map((sec) => (
              <tr key={sec.key} className="border-t">
                <th scope="row" className="sticky left-0 z-10 max-w-48 truncate bg-card px-2 py-1 text-left font-normal" title={sec.label}>
                  {sec.label}
                </th>
                {s.floors.map((f) => {
                  const c = s.cells.get(`${sec.key}|${f.key}`)
                  if (!c) return <td key={f.key} className="px-1 py-1 text-center text-muted-foreground">·</td>
                  const st = heatStyle(c.pct)
                  return (
                    <td key={f.key} className="p-0.5">
                      <button
                        type="button"
                        onClick={() => onOpen({ loc: f.path, section: sec.key })}
                        onMouseMove={(e) =>
                          t.show(
                            e,
                            <>
                              <div className="font-medium">
                                {sec.label} · {f.label}
                              </div>
                              <div>
                                {tr('Выполнено')}: <span className="font-medium tabular-nums">{pct(c.pct)}</span> · {tr('позиций: {{n}}', { n: c.n })}
                              </div>
                            </>,
                          )
                        }
                        className={`w-full min-w-9 rounded px-1 py-1 text-center tabular-nums ${st.className ?? ''}`}
                        style={{ background: st.background, color: st.color }}
                      >
                        {Math.round(c.pct)}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {tr('Цифры — процент выполнения. Чем зеленее, тем больше сделано:')}
        {[0, 10, 40, 60, 90, 100].map((v) => {
          const st = heatStyle(v)
          return (
            <span key={v} className={`rounded px-1.5 py-0.5 tabular-nums ${st.className ?? ''}`} style={{ background: st.background, color: st.color }}>
              {v === 0 ? tr('не начато') : v === 100 ? tr('готово') : `${v}%`}
            </span>
          )
        })}
        {tr('Точка — работы нет на этом этаже. Нажмите на ячейку, чтобы увидеть позиции.')}
      </p>
      {t.layer}
    </div>
  )
}
