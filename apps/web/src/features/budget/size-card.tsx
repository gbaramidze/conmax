import { tr } from '@/lib/tr'
import { currentLocale } from '@/lib/i18n'
import { useQueryClient } from '@tanstack/react-query'
import { Pencil } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { budgetErrorText, setBudgetSize, type BudgetSettings } from './api'
import { fullMoney } from './lookahead-model'

const nf = (n: number) => new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 0 }).format(n)

/** «Сколько стоит один номер и один метр»: бюджет, делённый на число номеров и на общую площадь. */
export function SizeCard({ projectId, bac, settings, canEdit }: { projectId: string; bac: number; settings: BudgetSettings; canEdit: boolean }) {
  const [editing, setEditing] = useState(false)
  const { keys_count: keys, gross_area: area } = settings
  const empty = !keys && !area
  if (empty && !canEdit) return null
  return (
    <section aria-labelledby="sum-size" className="rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 id="sum-size" className="text-base font-semibold">
          {tr('Сколько стоит один номер и один метр')}
        </h2>
        {canEdit && (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Pencil className="size-4" /> {empty ? tr('Указать номера и площадь') : tr('Изменить')}
          </Button>
        )}
      </div>
      {empty ? (
        <p className="mt-1 text-sm text-muted-foreground">{tr('Укажите число номеров и площадь здания — здесь появится цена за номер и за м².')}</p>
      ) : (
        <>
          <dl className="mt-3 grid gap-4 sm:grid-cols-2">
            {!!keys && (
              <div>
                <dt className="text-sm text-muted-foreground">{tr('Один номер')}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{fullMoney(bac / keys)}</dd>
                <p className="text-xs text-muted-foreground">{tr('бюджет ÷ число номеров: {{n}}', { n: nf(keys) })}</p>
              </div>
            )}
            {!!area && (
              <div>
                <dt className="text-sm text-muted-foreground">{tr('Один м²')}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{fullMoney(bac / area)}</dd>
                <p className="text-xs text-muted-foreground">{tr('бюджет ÷ общая площадь: {{n}} м²', { n: nf(area) })}</p>
              </div>
            )}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">{tr('Считается только по статьям, которые есть в бюджете. Чего в нём нет или стоит ноль, в цену не входит.')}</p>
        </>
      )}
      {editing && <SizeDialog projectId={projectId} settings={settings} onClose={() => setEditing(false)} />}
    </section>
  )
}

function SizeDialog({ projectId, settings, onClose }: { projectId: string; settings: BudgetSettings; onClose: () => void }) {
  const qc = useQueryClient()
  const [keys, setKeys] = useState(settings.keys_count ? String(settings.keys_count) : '')
  const [area, setArea] = useState(settings.gross_area ? String(settings.gross_area) : '')
  const [busy, setBusy] = useState(false)
  const parse = (s: string) => (s.trim() ? Number(s.replace(/\s/g, '').replace(',', '.')) : null)
  const k = parse(keys)
  const a = parse(area)
  const valid = (k === null || (Number.isInteger(k) && k > 0)) && (a === null || a > 0)
  const save = async () => {
    setBusy(true)
    try {
      await setBudgetSize(projectId, k, a)
      await qc.invalidateQueries({ queryKey: ['budget', 'settings', projectId] })
      onClose()
    } catch (e) {
      toast.error(budgetErrorText(e, tr('Не удалось сохранить.')))
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{tr('Номера и площадь')}</DialogTitle>
          <DialogDescription>{tr('На них делится бюджет. Пустое поле — показатель не показывается.')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="size-keys">{tr('Число номеров')}</Label>
            <Input id="size-keys" inputMode="numeric" value={keys} onChange={(e) => setKeys(e.target.value)} autoFocus />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="size-area">{tr('Общая площадь здания, м²')}</Label>
            <Input id="size-area" inputMode="decimal" value={area} onChange={(e) => setArea(e.target.value)} />
          </div>
          {!valid && <p className="text-sm text-red-700 dark:text-red-300">{tr('Число номеров и площадь должны быть больше нуля.')}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {tr('Отмена')}
          </Button>
          <Button disabled={busy || !valid} onClick={() => void save()}>
            {tr('Сохранить')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
