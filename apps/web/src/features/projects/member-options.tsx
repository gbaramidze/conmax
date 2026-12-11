import type { SearchOption } from '@/components/search-select'
import { UserAvatar } from '@/features/profile/avatar'
import { tr, trData } from '@/lib/tr'

interface MemberLike {
  user: { id: string; full_name: string; avatar_path?: string | null } | null
  role?: { name: string } | null
  organization?: { name: string } | null
}

/**
 * Участники проекта как строки для SearchSelect: фото или инициалы, имя, под ним должность и организация.
 * По алфавиту, без повторов; текущий пользователь помечен «(вы)». Поиск в SearchSelect идёт и по должности, и по организации.
 */
export function memberOptions(members: readonly MemberLike[] | undefined, me?: string): SearchOption[] {
  const seen = new Set<string>()
  const rows: SearchOption[] = []
  for (const m of members ?? []) {
    if (!m.user || seen.has(m.user.id)) continue
    seen.add(m.user.id)
    rows.push({
      value: m.user.id,
      label: m.user.id === me ? `${m.user.full_name} ${tr('(вы)')}` : m.user.full_name,
      hint: [trData(m.role?.name), m.organization?.name].filter(Boolean).join(' · ') || undefined,
      avatar: <UserAvatar name={m.user.full_name} path={m.user.avatar_path} className="size-8 text-xs" />,
    })
  }
  return rows.sort((a, b) => a.label.localeCompare(b.label))
}
