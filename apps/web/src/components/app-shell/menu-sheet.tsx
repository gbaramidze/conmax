import { useRouterState } from '@tanstack/react-router'
import { Bell, ChevronRight, Pin, Search, UserRound, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NavLink } from '@/components/app-shell/nav-link'
import { isEntryActive, useGeneralNav, useProjectNav, type NavEntry } from '@/components/app-shell/nav-model'
import { useNavPins } from '@/components/app-shell/nav-pins'
import { matchSections } from '@/components/app-shell/nav-search'
import { SheetHandle } from '@/components/app-shell/sheet-handle'
import { UserMenu } from '@/components/app-shell/user-menu'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { BadgeCount } from '@/features/notifications/bell'
import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'

const row = 'flex min-h-12 w-full min-w-0 items-center gap-3.5 rounded-lg px-2.5 text-left text-base outline-none active:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

function EntryRow({ entry, active, onPick, showGroup, pin }: { entry: NavEntry; active: boolean; onPick: () => void; showGroup?: boolean; pin?: { pinned: boolean; onToggle: (id: string) => void } }) {
  return (
    <li className="flex items-center">
      <NavLink to={entry.to} params={entry.params} search={entry.search} onClick={onPick} className={cn(row, active && 'bg-signal/25 font-medium')}>
        <entry.icon className={cn('size-5 shrink-0', !active && 'text-muted-foreground')} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{entry.label}</span>
          {showGroup && entry.group && <span className="block truncate text-xs font-normal text-muted-foreground">{entry.group}</span>}
        </span>
        <BadgeCount value={entry.badge ?? 0} />
      </NavLink>
      {pin && (
        <button
          type="button"
          onClick={() => pin.onToggle(entry.id)}
          aria-label={pin.pinned ? tr('Открепить «{{name}}»', { name: entry.label }) : tr('Закрепить «{{name}}»', { name: entry.label })}
          className="flex size-12 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none active:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <Pin className={cn('size-[18px]', pin.pinned && 'fill-signal text-foreground')} aria-hidden />
        </button>
      )}
    </li>
  )
}

/**
 * «Меню» на телефоне: поиск раздела, закреплённые плитками и все разделы проекта группами (раскрыта одна), на второй вкладке —
 * страницы компании и личное. Профиль, тема и язык — под аватаром рядом с поиском.
 */
export function MenuSheet({ code, open, onOpenChange }: { code: string | undefined; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        // фокус на самой шторке, а не в поле поиска: иначе сразу выезжает клавиатура
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement | null)?.focus()
        }}
        className="h-[min(88svh,46rem)] gap-0 rounded-t-2xl p-0 outline-none lg:hidden"
      >
        <SheetHandle onClose={() => onOpenChange(false)} />
        <MenuBody code={code} close={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  )
}

function MenuBody({ code, close }: { code: string | undefined; close: () => void }) {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const { overview, groups, active, pinned: pinnedOf } = useProjectNav(code)
  const { personal, company, projects, inbox } = useGeneralNav()
  const { pins, loading, toggle } = useNavPins()
  const pinned = pinnedOf(pins)
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<'project' | 'general'>(code ? 'project' : 'general')
  // сразу раскрыта группа открытого раздела, если он не закреплён (закреплённый виден плиткой)
  const [group, setGroup] = useState<string | null>(() => (active && !pins.includes(active) ? (groups.find((g) => g.items.some((e) => e.id === active))?.id ?? null) : null))

  const me: NavEntry[] = [
    { id: 'profile', to: '/profile', icon: UserRound, label: t('profile') },
    { id: 'notification-settings', to: '/settings/notifications', icon: Bell, label: t('notifications') },
  ]
  // «Чат» есть в нижней полосе, поэтому в списке его нет, но поиском он находится
  const general = [projects, ...personal.filter((e) => e.id !== 'chat')]
  const isActive = (e: NavEntry) => (e.params ? e.id === active : isEntryActive(e, pathname))
  const all = [...(overview ? [overview] : []), ...groups.flatMap((g) => g.items), projects, ...personal, inbox, ...company, ...me]
  const found = matchSections(all, query)

  return (
    <>
      <SheetTitle className="sr-only">{t('menu')}</SheetTitle>
      <SheetDescription className="sr-only">{tr('Разделы проекта, страницы компании и личное.')}</SheetDescription>
      <div className="flex shrink-0 items-center gap-1 pl-4 pr-2">
        <div className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg bg-muted px-3 focus-within:ring-2 focus-within:ring-ring">
          <Search className="size-[18px] shrink-0 text-muted-foreground" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr('Найти раздел')}
            aria-label={tr('Найти раздел')}
            enterKeyHint="search"
            className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label={tr('Очистить')} className="-mr-2 flex size-9 shrink-0 items-center justify-center rounded text-muted-foreground">
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>
        <UserMenu variant="topbar" />
      </div>

      {query.trim() ? (
        <ul className="min-h-0 flex-1 overflow-y-auto px-3 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2">
          {found.map((e) => (
            <EntryRow key={`${e.params ? 'p' : 'g'}-${e.id}`} entry={e} active={isActive(e)} onPick={close} showGroup />
          ))}
          {found.length === 0 && <li className="px-2.5 py-8 text-center text-sm text-muted-foreground">{tr('Такого раздела нет. Проверьте название или найдите документ через поиск вверху экрана.')}</li>}
        </ul>
      ) : (
        <>
          {code && (
            <div role="group" aria-label={t('menu')} className="mx-4 mt-2.5 grid shrink-0 grid-cols-2 rounded-lg bg-muted p-1">
              {(
                [
                  ['project', tr('Проект')],
                  ['general', tr('Компания и моё')],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={tab === k}
                  onClick={() => setTab(k)}
                  className={cn('min-h-10 truncate rounded-md px-2 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-ring', tab === k ? 'bg-card font-semibold shadow-soft' : 'text-muted-foreground')}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3">
            {tab === 'project' && overview ? (
              <>
                <ul className="grid grid-cols-4 gap-2 px-1" aria-label={tr('Закреплённые')}>
                  {[overview, ...pinned].map((e) => (
                    <li key={e.id} className="flex min-w-0">
                      <NavLink
                        to={e.to}
                        params={e.params}
                        search={e.search}
                        onClick={close}
                        className={cn(
                          'flex h-[4.75rem] w-full min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl px-0.5 text-center text-[12.5px] leading-tight [&:lang(ka)]:text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          active === e.id ? 'bg-signal font-semibold text-signal-foreground' : 'bg-muted active:bg-secondary',
                        )}
                      >
                        <e.icon className="size-[22px] shrink-0" aria-hidden />
                        <span className="line-clamp-2 max-w-full">{e.label}</span>
                      </NavLink>
                    </li>
                  ))}
                </ul>
                {!loading && pins.length === 0 && <p className="px-2.5 pt-2.5 text-sm text-muted-foreground">{tr('Нажмите булавку у раздела, и он появится здесь.')}</p>}
                <ul className="mt-2.5 flex flex-col">
                  {groups.map((g) => {
                    const expanded = group === g.id
                    const inside = !expanded && !!active && !pinned.some((e) => e.id === active) && g.items.some((e) => e.id === active)
                    return (
                      <li key={g.id} className="border-t first:border-t-0">
                        <button type="button" aria-expanded={expanded} aria-controls={`menu-group-${g.id}`} onClick={() => setGroup(expanded ? null : g.id)} className={cn(row, (expanded || inside) && 'font-medium')}>
                          <span className="relative">
                            <g.icon className={cn('size-5', !expanded && !inside && 'text-muted-foreground')} aria-hidden />
                            {inside && <span aria-hidden className="absolute -right-1 -top-1 size-2 rounded-full bg-signal ring-2 ring-popover" />}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{g.label}</span>
                          <ChevronRight className={cn('size-[18px] shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', expanded && 'rotate-90')} aria-hidden />
                        </button>
                        {expanded && (
                          <ul id={`menu-group-${g.id}`} className="mb-2 ml-[1.35rem] border-l pl-2">
                            {g.items.map((e) => (
                              <EntryRow key={e.id} entry={e} active={isActive(e)} onPick={close} pin={{ pinned: pins.includes(e.id), onToggle: toggle }} />
                            ))}
                          </ul>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </>
            ) : (
              [general, company, me].map((list, i) => (
                <ul key={i} className="border-t py-1.5 first:border-t-0 first:pt-0">
                  {list.map((e) => (
                    <EntryRow key={e.id} entry={e} active={isActive(e)} onPick={close} />
                  ))}
                </ul>
              ))
            )}
          </div>
        </>
      )}
    </>
  )
}
