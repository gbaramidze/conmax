import { ExternalLink, ShieldAlert } from 'lucide-react'
import { useEffect, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { externalLink, goExternal, guardExternalLinks } from '@/lib/open-link'
import { tr } from '@/lib/tr'

/** Имя сайта из адреса. «https://bank.ge@evil.example» — это evil.example, поэтому показываем то, куда откроется браузер */
function siteOf(href: string): string {
  try {
    return new URL(href).host
  } catch {
    return href
  }
}

/** Предупреждение перед переходом на чужой сайт. Стоит один раз на всё приложение (main.tsx), вызывается через openExternal */
export function ExternalLinkDialog() {
  const { open, href } = useSyncExternalStore(externalLink.subscribe, externalLink.get)
  useEffect(() => guardExternalLinks(document), [])
  return (
    <Dialog open={open} onOpenChange={(v) => !v && externalLink.close()}>
      {/* клавиши не уходят странице под окном: в почте Esc закрыл бы письмо, а Delete удалил бы его */}
      <DialogContent role="alertdialog" showCloseButton={false} onEscapeKeyDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
            <ShieldAlert className="size-6" aria-hidden />
          </span>
          <DialogHeader className="min-w-0 flex-1">
            <DialogTitle className="text-base leading-snug font-semibold">{tr('Вы переходите на сторонний сайт')}</DialogTitle>
            <DialogDescription>{tr('Это не CONMAX. Не вводите там логин и пароль от почты или CONMAX, данные карты и коды из СМС.')}</DialogDescription>
          </DialogHeader>
        </div>
        <div className="min-w-0 rounded-md border bg-muted/50 px-3 py-2">
          <p className="font-semibold [overflow-wrap:anywhere]">{siteOf(href)}</p>
          <p className="line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]" title={href}>{href}</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={externalLink.close}>{tr('Отмена')}</Button>
          <Button
            type="button"
            onClick={() => {
              externalLink.close()
              goExternal(href)
            }}
          >
            <ExternalLink />
            {tr('Перейти на сайт')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
