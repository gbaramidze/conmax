/** Поиск по названиям разделов. Без импортов приложения: чистая функция. */

const norm = (s: string) => s.toLocaleLowerCase().replaceAll('ё', 'е').trim()

/** Насколько раздел подходит запросу: меньше — лучше, null — не подходит. */
function rank(q: string, label: string, group: string): number | null {
  const l = norm(label)
  if (l.startsWith(q)) return 0
  if (l.split(/[\s\-/]+/).some((w) => w.startsWith(q))) return 1
  // одна буква находит только начала слов в названии, иначе подходит почти всё
  if (q.length < 2) return null
  if (l.includes(q)) return 2
  return norm(group)
    .split(/[\s\-/]+/)
    .some((w) => w.startsWith(q))
    ? 3
    : null
}

/** Разделы, подходящие запросу: сначала по началу названия, затем по словам внутри и по названию группы. Порядок меню сохраняется. */
export function matchSections<T extends { label: string; group?: string }>(entries: readonly T[], query: string): T[] {
  const q = norm(query)
  if (!q) return []
  return entries
    .map((e, i) => ({ e, i, r: rank(q, e.label, e.group ?? '') }))
    .filter((x) => x.r !== null)
    .sort((a, b) => a.r! - b.r! || a.i - b.i)
    .map((x) => x.e)
}
