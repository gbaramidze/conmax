import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { SearchSelect } from '@/components/search-select'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { disciplinesQuery, flattenDisciplines } from '@/features/disciplines/api'
import { placesText } from '@/features/forms/answers'
import { deleteDuty, floorDutiesQuery, formError, saveDuty, type FloorDuty } from '@/features/forms/api'
import { FloorPicker, Segmented } from '@/features/forms/fields'
import { locationsQuery } from '@/features/locations/api'
import { UserAvatar } from '@/features/profile/avatar'
import { organizationsQuery, projectMembersQuery } from '@/features/projects/api'
import { memberOptions } from '@/features/projects/member-options'
import { tr, trData } from '@/lib/tr'

interface Draft {
  id: string | null
  kind: 'org' | 'user'
  who: string
  discipline: string
  whole: boolean
  locations: string[]
}

/** Кто за какие этажи отвечает: по этой таблице форма сама предлагает подрядчиков и добавляет супервайзеров. */
export function FloorDuties({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient()
  const { data: duties = [], isLoading } = useQuery(floorDutiesQuery(projectId))
  const { data: locations = [] } = useQuery(locationsQuery(projectId))
  const { data: disciplines = [] } = useQuery(disciplinesQuery(projectId))
  const { data: orgs = [] } = useQuery(organizationsQuery)
  const { data: members = [] } = useQuery(projectMembersQuery(projectId))
  const [draft, setDraft] = useState<Draft | null>(null)
  const [removing, setRemoving] = useState<FloorDuty | null>(null)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['forms', projectId] })
  const save = useMutation({
    mutationFn: (d: Draft) =>
      saveDuty(projectId, {
        id: d.id,
        organization_id: d.kind === 'org' ? d.who : null,
        user_id: d.kind === 'user' ? d.who : null,
        discipline_id: d.discipline || null,
        whole_project: d.whole,
        location_ids: d.whole ? [] : d.locations,
      }),
    onSuccess: () => {
      setDraft(null)
      return refresh()
    },
    onError: (e) => toast.error(formError(e)),
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteDuty(id),
    onSuccess: () => {
      setRemoving(null)
      return refresh()
    },
    onError: (e) => toast.error(formError(e)),
  })
  const start = (kind: Draft['kind']) => setDraft({ id: null, kind, who: '', discipline: '', whole: false, locations: [] })
  const name = (d: FloorDuty) => d.organization?.name ?? d.user?.full_name ?? '—'
  const groups = [
    { kind: 'org' as const, title: tr('Подрядчики'), add: tr('Добавить подрядчика'), empty: tr('Пока никого. Запишите подрядчиков, и форма сама предложит нужных по этажу и виду работ.'), rows: duties.filter((d) => d.organization_id) },
    { kind: 'user' as const, title: tr('Супервайзеры и ответственные'), add: tr('Добавить человека'), empty: tr('Пока никого. Эти люди получают форму автоматически, когда выбран их этаж.'), rows: duties.filter((d) => d.user_id) },
  ]

  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <section key={g.kind} className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-soft">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{g.title}</h3>
            <Button size="sm" variant="outline" onClick={() => start(g.kind)}>
              <Plus /> {g.add}
            </Button>
          </div>
          {g.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{isLoading ? tr('Загружаем…') : g.empty}</p>
          ) : (
            <ul className="divide-y">
              {g.rows.map((d) => (
                <li key={d.id} className="flex items-center gap-3 py-2 text-sm">
                  {d.organization_id ? <Building2 className="size-5 shrink-0 text-muted-foreground" aria-hidden /> : <UserAvatar name={name(d)} path={d.user?.avatar_path ?? null} className="size-7 text-[11px]" />}
                  <div className="flex min-w-0 flex-1 flex-col sm:flex-row sm:gap-4">
                    <span className="font-medium sm:w-48 sm:shrink-0">{name(d)}</span>
                    <span className="min-w-0 flex-1">{d.whole_project ? tr('Весь проект') : placesText(d.location_ids, locations)}</span>
                    <span className="text-muted-foreground sm:w-48">{d.discipline_id ? trData(disciplines.find((x) => x.id === d.discipline_id)?.name) : tr('все виды работ')}</span>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={tr('Изменить: {{name}}', { name: name(d) })}
                    onClick={() => setDraft({ id: d.id, kind: d.organization_id ? 'org' : 'user', who: (d.organization_id ?? d.user_id)!, discipline: d.discipline_id ?? '', whole: d.whole_project, locations: d.location_ids })}
                  >
                    <Pencil />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label={tr('Убрать: {{name}}', { name: name(d) })} onClick={() => setRemoving(d)}>
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}

      {draft && (
        <Dialog open onOpenChange={(o) => !o && setDraft(null)}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{draft.kind === 'org' ? tr('Подрядчик и его этажи') : tr('Ответственный и его этажи')}</DialogTitle>
              <DialogDescription>{draft.kind === 'org' ? tr('Форма предложит его, когда выбраны эти этажи.') : tr('Он получит форму сам, когда выбраны эти этажи.')}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5 text-sm">
                {draft.kind === 'org' ? tr('Организация') : tr('Человек')}
                <SearchSelect
                  ariaLabel={draft.kind === 'org' ? tr('Организация') : tr('Человек')}
                  value={draft.who}
                  onChange={(who) => setDraft({ ...draft, who })}
                  options={draft.kind === 'org' ? orgs.filter((o) => o.kind !== 'own').map((o) => ({ value: o.id, label: o.name })) : memberOptions(members)}
                />
              </div>
              <div className="flex flex-col gap-1.5 text-sm">
                {tr('Вид работ')}
                <SearchSelect
                  ariaLabel={tr('Вид работ')}
                  value={draft.discipline}
                  onChange={(discipline) => setDraft({ ...draft, discipline })}
                  noneLabel={tr('Все виды работ')}
                  options={flattenDisciplines(disciplines).map((d) => ({ value: d.id, label: `${'– '.repeat(d.depth)}${trData(d.name)}`, hint: d.code }))}
                />
              </div>
              <div className="flex flex-col gap-2 text-sm">
                {tr('Где')}
                <Segmented label={tr('Где')} value={draft.whole ? 'all' : 'floors'} onChange={(v) => setDraft({ ...draft, whole: v === 'all' })} options={[{ value: 'floors', label: tr('Этажи') }, { value: 'all', label: tr('Весь проект') }]} />
                {!draft.whole && <FloorPicker projectId={projectId} value={draft.locations} onChange={(ids) => setDraft({ ...draft, locations: ids })} />}
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setDraft(null)}>
                {tr('Отмена')}
              </Button>
              <Button disabled={save.isPending || !draft.who || (!draft.whole && draft.locations.length === 0)} onClick={() => save.mutate(draft)}>
                {tr('Сохранить')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {removing && (
        <Dialog open onOpenChange={(o) => !o && setRemoving(null)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>{tr('Убрать: {{name}}?', { name: name(removing) })}</DialogTitle>
              <DialogDescription>{tr('Уже отправленные формы не изменятся.')}</DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setRemoving(null)}>
                {tr('Отмена')}
              </Button>
              <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(removing.id)}>
                {tr('Убрать')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
