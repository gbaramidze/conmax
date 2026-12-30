// Имя человека из вопроса → имя, как оно записано в CONMAX. Спрашивают по-русски о «გიორგი ბარამიძე», по-грузински
// о «Михаил Мастеров», в любом падеже; без этого база честно отвечает «0 задач», и человек получает неправду.

const KA: Record<string, string> = {
  ა: 'а', ბ: 'б', გ: 'г', დ: 'д', ე: 'е', ვ: 'в', ზ: 'з', თ: 'т', ი: 'и', კ: 'к', ლ: 'л', მ: 'м', ნ: 'н', ო: 'о', პ: 'п', ჟ: 'ж', რ: 'р',
  ს: 'с', ტ: 'т', უ: 'у', ფ: 'ф', ქ: 'к', ღ: 'г', ყ: 'к', შ: 'ш', ჩ: 'ч', ც: 'ц', ძ: 'дз', წ: 'ц', ჭ: 'ч', ხ: 'х', ჯ: 'дж', ჰ: 'х',
}
const LATIN: [RegExp, string][] = [
  [/shch/g, 'ш'], [/sh/g, 'ш'], [/ch/g, 'ч'], [/kh/g, 'х'], [/gh/g, 'г'], [/zh/g, 'ж'], [/dz/g, 'дз'], [/ts/g, 'ц'], [/ya/g, 'иа'], [/yu/g, 'иу'], [/yo/g, 'е'],
  [/a/g, 'а'], [/b/g, 'б'], [/c/g, 'к'], [/d/g, 'д'], [/e/g, 'е'], [/f/g, 'ф'], [/g/g, 'г'], [/h/g, 'х'], [/i/g, 'и'], [/j/g, 'дж'], [/k/g, 'к'], [/l/g, 'л'],
  [/m/g, 'м'], [/n/g, 'н'], [/o/g, 'о'], [/p/g, 'п'], [/q/g, 'к'], [/r/g, 'р'], [/s/g, 'с'], [/t/g, 'т'], [/u/g, 'у'], [/v/g, 'в'], [/w/g, 'в'], [/x/g, 'кс'], [/y/g, 'и'], [/z/g, 'з'],
]

/** Грубая запись звучания: одинакова для «Барамидзе», «ბარამიძე» и «Baramidze» */
function sound(word: string): string {
  let s = word.toLowerCase().replace(/[ა-ჿ]/g, (c) => KA[c] ?? '')
  for (const [from, to] of LATIN) s = s.replace(from, to)
  return s.replace(/ё/g, 'е').replace(/[ьъ’'`]/g, '').replace(/[йы]/g, 'и').replace(/э/g, 'е').replace(/щ/g, 'ш').replace(/я/g, 'иа').replace(/ю/g, 'иу')
}

const TO_LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
  у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}
/** Имя латиницей — для поиска в Outlook: там отправители чаще записаны так */
export const latin = (s: string) => sound(s).replace(/[а-я]/g, (c) => TO_LATIN[c] ?? '')

/** Варианты звучания каждого слова: «ё» по-грузински пишут «იო», а по-русски часто просто «е» */
export const words = (s: string): string[][] =>
  s.split(/[^\p{L}]+/u).filter((w) => w.length > 1).map((w) => (/ё/i.test(w) ? [sound(w), sound(w.replace(/ё/gi, 'ио'))] : [sound(w)]))
export const fit = (a: string[], b: string[]) => a.some((x) => b.some((y) => same(x, y)))

/** Одно слово в разных падежах: расходятся только окончания */
function same(a: string, b: string): boolean {
  const n = Math.min(a.length, b.length)
  if (n < 3) return a === b
  let common = 0
  while (common < n && a[common] === b[common]) common++
  return common >= Math.max(3, n - (n >= 6 ? 2 : 1)) && Math.max(a.length, b.length) - common <= 4
}

/** Единственный человек, чьё имя подходит ко всем словам; иначе null — пусть ищет база */
export function findPerson(asked: string, names: string[]): string | null {
  const query = words(asked)
  if (query.length === 0) return null
  const all = [...new Set(names)]
  const fits = all.filter((name) => {
    const own = words(name)
    return query.every((q) => own.some((w) => fit(q, w)))
  })
  if (fits.length > 0) return fits.length === 1 ? fits[0] : null
  // «Георгий Барамидзе» о «გიორგი ბარამიძე»: имя в двух языках разное, фамилия одна
  const last = query.length > 1 ? all.filter((name) => fit(query[query.length - 1], words(name).at(-1) ?? [])) : []
  return last.length === 1 ? last[0] : null
}
