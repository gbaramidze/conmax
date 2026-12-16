import { tr } from '@/lib/tr'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link2, Search, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { locationLabel, locationsQuery } from '@/features/locations/api'
import { LocationPicker } from '@/features/locations/location-picker'
import { scheduleErrorText, setActivityVolumes, shownPercent, volumeLinksQuery, volumeWorksQuery, type Activity, type VolumeLink, type VolumeWork } from '@/features/schedule/api'
import { formatQty } from '@/features/volumes/api'

/** Факт работы графика словами: «1 800 из 8 000 м²» или «среднее по позициям», если единицы разные. */
export function volumeFactText(a: Activity): string {
  return a.plan_quantity === null
    ? tr('среднее по позициям: единицы измерения разные')
    : tr('{{done}} из {{plan}} {{unit}}', { done: formatQty(a.done_quantity ?? 0), plan: formatQty(a.plan_quantity), unit: a.quantity_unit ?? '' })
}

const workPercent = (w: VolumeWork) => shownPercent(w.planned > 0 ? (w.done / w.planned) * 100 : 0)

function bySection(works: VolumeWork[]): [string | null, VolumeWork[]][] {
  const map = new Map<string | null, VolumeWork[]>()
  for (const w of works) map.set(w.section, [...(map.get(w.section) ?? []), w])
  return [...map]
}

/** Список работ «Объёмов» с флажками: по разделам, с поиском. */
function WorkChecklist({ works, picked, onChange }: { works: VolumeWork[]; picked: Set<string>; onChange: (next: Set<string>) => void }) {
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const groups = useMemo(() => bySection(works.filter((w) => !q || `${w.code ?? ''} ${w.name} ${w.section ?? ''}`.toLowerCase().includes(q))), [works, q])
  const set = (keys: string[], on: boolean) => {
    const next = new Set(picked)
    for (const k of keys) if (on) next.add(k)
    else next.delete(k)
    onChange(next)
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('Найти работу')} aria-label={tr('Найти работу')} className="pl-9" />
      </div>
      <div className="max-h-[40svh] overflow-y-auto rounded-lg border">
        {groups.length === 0 && <p className="p-4 text-sm text-muted-foreground">{tr('Ничего не найдено.')}</p>}
        {groups.map(([section, list]) => {
          const on = list.filter((w) => picked.has(w.work_key)).length
          return (
            <fieldset key={section ?? ''} className="border-b last:border-b-0">
              <label className="flex min-h-9 cursor-pointer items-center gap-2 bg-muted/50 px-3 py-1.5 text-sm font-medium">
                <input
                  type="checkbox"
                  className="size-4 shrink-0"
                  checked={on === list.length}
                  ref={(el) => {
                    if (el) el.indeterminate = on > 0 && on < list.length
                  }}
                  onChange={(e) => set(list.map((w) => w.work_key), e.target.checked)}
                />
                <span className="min-w-0 flex-1">{section ?? tr('Без раздела')}</span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {on}/{list.length}
                </span>
              </label>
              {list.map((w) => (
                <label key={w.work_key} className="flex min-h-9 cursor-pointer items-start gap-2 px-3 py-1.5 text-sm hover:bg-muted/40">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={picked.has(w.work_key)} onChange={(e) => set([w.work_key], e.target.checked)} />
                  <span className="min-w-0 flex-1">
                    {w.code && <span className="ident mr-1.5 text-xs text-muted-foreground">{w.code}</span>}
                    {w.name}
                    <span className="block text-xs text-muted-foreground">{tr('{{done}} из {{plan}} {{unit}}', { done: formatQty(w.done), plan: formatQty(w.planned), unit: w.unit })}</span>
                  </span>
                  <span className="text-xs tabular-nums text-muted-foreground">{workPercent(w)}%</span>
                </label>
              ))}
            </fieldset>
          )
        })}
      </div>
    </div>
  )
}

/** «Создать из объёмов»: раздел станет группой, работа — строкой графика, процент будет считаться сам. */
export function CreateFromVolumesDialog({
  projectId,
  busy,
  onClose,
  onCreate,
}: {
  projectId: string
  busy: boolean
  onClose: () => void
  onCreate: (v: { keys: string[]; durationDays: number }) => void
}) {
  const { data: works, isError } = useQuery({ ...volumeWorksQuery(projectId), refetchOnMount: 'always' })
  const free = useMemo(() => (works ?? []).filter((w) => w.linked === 0), [works])
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [duration, setDuration] = useState('10')
  const chosen = picked ?? new Set(free.map((w) => w.work_key)) // сначала отмечено всё
  const keys = free.filter((w) => chosen.has(w.work_key)).map((w) => w.work_key)

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{tr('Создать график из объёмов')}</DialogTitle>
          <DialogDescription>{tr('Раздел станет группой, работа — строкой графика. Процент выполнения будет считаться сам по факту из «Объёмов».')}</DialogDescription>
        </DialogHeader>
        {isError ? (
          <p className="text-sm text-destructive">{tr('Не удалось загрузить работы из «Объёмов».')}</p>
        ) : !works ? (
          <p className="text-sm text-muted-foreground">{tr('Загружаем работы…')}</p>
        ) : free.length === 0 ? (
          <p className="rounded-lg border bg-muted/40 p-4 text-sm">{works.length === 0 ? tr('В «Объёмах» пока нет работ. Сначала загрузите туда файл Excel.') : tr('Все работы из «Объёмов» уже есть в графике.')}</p>
        ) : (
          <>
            <WorkChecklist works={free} picked={chosen} onChange={setPicked} />
            {works.length > free.length && <p className="text-xs text-muted-foreground">{tr('Уже в графике и здесь не показаны: {{n}}', { n: works.length - free.length })}</p>}
            <div className="flex flex-col gap-2">
              <Label htmlFor="fv-dur">{tr('Длительность каждой работы, рабочих дней')}</Label>
              <Input id="fv-dur" type="number" min={1} max={5000} value={duration} onChange={(e) => setDuration(e.target.value)} className="sm:w-40" />
              <p className="text-xs text-muted-foreground">{tr('Это заготовка: в Excel нет сроков. Потом задайте каждой работе свою длительность и зависимости, иначе все работы начнутся одновременно.')}</p>
            </div>
          </>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>{tr('Отмена')}</Button>
          <Button type="button" disabled={busy || keys.length === 0} onClick={() => onCreate({ keys, durationDays: Math.min(5000, Math.max(1, Math.round(Number(duration) || 1))) })}>
            {busy ? tr('Создаём…') : tr('Создать работ: {{length}}', { length: keys.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Блок в карточке работы: откуда берётся процент и кнопка связи с «Объёмами». */
export function VolumeLinkBlock({ projectId, a, canEdit }: { projectId: string; a: Activity; canEdit: boolean }) {
  const [open, setOpen] = useState(false)
  const linked = a.progress_method === 'volumes'
  const { data: links } = useQuery({ ...volumeLinksQuery(a.id), enabled: linked })
  const { data: works } = useQuery({ ...volumeWorksQuery(projectId), enabled: linked })
  const { data: locations = [] } = useQuery(locationsQuery(projectId))
  const places = links?.[0]?.location_ids ?? []

  return (
    <div className="flex flex-col gap-2 text-sm">
      {linked && (
        <div className="rounded-lg bg-muted/50 p-3">
          <p className="font-medium">
            {tr('Из объёмов:')} {volumeFactText(a)}
          </p>
          <ul className="mt-1 text-xs text-muted-foreground">
            {(links ?? []).map((l) => {
              const w = works?.find((x) => x.work_key === l.work_key)
              return <li key={l.work_key}>{w ? `${w.code ? `${w.code} · ` : ''}${w.name}` : works ? tr('Этой работы больше нет в «Объёмах»') : '…'}</li>
            })}
          </ul>
          {places.length > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              {tr('Места:')} {places.map((id) => locationLabel(locations.find((x) => x.id === id)?.path ?? '', locations)).join(', ')}
            </p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">{tr('Считается по подтверждённому факту и обновляется сам.')}</p>
        </div>
      )}
      {canEdit && (
        <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setOpen(true)} disabled={linked && !links}>
          <Link2 />
          {linked ? tr('Изменить связь с объёмами') : tr('Брать процент из объёмов')}
        </Button>
      )}
      {open && <VolumeLinkDialog projectId={projectId} a={a} links={linked ? (links ?? []) : []} onClose={() => setOpen(false)} />}
    </div>
  )
}

function VolumeLinkDialog({ projectId, a, links, onClose }: { projectId: string; a: Activity; links: VolumeLink[]; onClose: () => void }) {
  const qc = useQueryClient()
  const { data: works, isError } = useQuery({ ...volumeWorksQuery(projectId), refetchOnMount: 'always' })
  const { data: locations = [] } = useQuery(locationsQuery(projectId))
  const [picked, setPicked] = useState(() => new Set(links.map((l) => l.work_key)))
  const [places, setPlaces] = useState<string[]>(() => (links.length > 0 ? links[0].location_ids : a.location_id ? [a.location_id] : []))
  const [busy, setBusy] = useState(false)

  const save = async (keys: string[]) => {
    setBusy(true)
    try {
      await setActivityVolumes(a.id, keys, places)
      await qc.invalidateQueries({ queryKey: ['schedule'] })
      toast.success(keys.length > 0 ? tr('Процент теперь берётся из объёмов') : tr('Связь с объёмами снята, процент можно вводить вручную'))
      onClose()
    } catch (e) {
      toast.error(scheduleErrorText(e, tr('Не удалось сохранить связь с объёмами.')))
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{tr('Процент из объёмов')}</DialogTitle>
          <DialogDescription>{a.name}</DialogDescription>
        </DialogHeader>
        {isError ? (
          <p className="text-sm text-destructive">{tr('Не удалось загрузить работы из «Объёмов».')}</p>
        ) : !works ? (
          <p className="text-sm text-muted-foreground">{tr('Загружаем работы…')}</p>
        ) : works.length === 0 ? (
          <p className="rounded-lg border bg-muted/40 p-4 text-sm">{tr('В «Объёмах» пока нет работ. Сначала загрузите туда файл Excel.')}</p>
        ) : (
          <>
            <WorkChecklist works={works} picked={picked} onChange={setPicked} />
            <div className="flex flex-col gap-2">
              <Label>{tr('Только эти места')}</Label>
              {places.length > 0 && (
                <ul className="flex flex-wrap gap-1.5">
                  {places.map((id) => (
                    <li key={id} className="flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 pl-2 text-xs">
                      {locationLabel(locations.find((l) => l.id === id)?.path ?? '', locations)}
                      <Button type="button" size="icon" variant="ghost" className="size-6" aria-label={tr('Убрать место')} onClick={() => setPlaces((p) => p.filter((x) => x !== id))}>
                        <X />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <LocationPicker projectId={projectId} value={null} placeholder={places.length > 0 ? tr('Добавить ещё место') : tr('Все места. Выбрать этаж или секцию')} onChange={(id) => setPlaces((p) => (p.includes(id) ? p : [...p, id]))} />
            </div>
          </>
        )}
        <DialogFooter>
          {links.length > 0 && (
            <Button type="button" variant="outline" className="sm:mr-auto" disabled={busy} onClick={() => void save([])}>{tr('Снять связь')}</Button>
          )}
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>{tr('Отмена')}</Button>
          <Button type="button" disabled={busy || picked.size === 0} onClick={() => void save([...picked])}>
            {busy ? tr('Сохраняем…') : tr('Сохранить')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
