// Перевод письма, чистая часть: деление на куски, строительные термины, сверка чисел. Сам запрос к модели — mail.ts.
import { weight } from './letters.ts'
import type { Lang } from './prompt.ts'

/** На каком языке письмо: каких букв больше. null — букв почти нет */
export function scriptOf(text: string): Lang | null {
  const n = { ka: text.match(/[ა-ჿ]/g)?.length ?? 0, ru: text.match(/[а-яё]/gi)?.length ?? 0, en: text.match(/[a-z]/gi)?.length ?? 0 }
  const top = (Object.keys(n) as Lang[]).sort((a, b) => n[b] - n[a])[0]
  return n[top] < 3 ? null : top
}

/** Куски до limit: по абзацам, длинный абзац — по предложениям. gap — чем кусок отделён от предыдущего */
export function pieces(text: string, limit: number): { gap: string; text: string }[] {
  const out: { gap: string; text: string }[] = []
  const add = (gap: string, part: string) => {
    const last = out.at(-1)
    if (last && weight(last.text) + weight(part) <= limit) last.text += gap + part
    else out.push({ gap: last ? gap : '', text: part })
  }
  const blocks = text.split(/(\n+)/)
  for (let i = 0; i < blocks.length; i += 2) {
    const gap = blocks[i - 1] ?? ''
    if (weight(blocks[i]) <= limit) {
      if (blocks[i]) add(gap, blocks[i])
      continue
    }
    // предложение длиннее предела (таблица одной строкой, адрес) режется по словам, сплошное слово — как есть
    const sentences = blocks[i].split(/(?<=[.!?;])(\s+)/)
    for (let j = 0; j < sentences.length; j += 2) {
      const before = j === 0 ? gap : sentences[j - 1]
      const s = sentences[j]
      const cut = weight(s) <= limit ? [s] : (s.match(new RegExp(`[^]{1,${limit}}(?:(?<=\\s)|$)|[^]{1,${limit}}`, 'g')) ?? [s])
      cut.forEach((x, k) => add(k === 0 ? before : '', x))
    }
  }
  return out
}

/**
 * Термины, на которых маленькая модель ошибается: «მინაპაკეტი» у неё «минеральный пакет», «узел» — node.
 * Начало слова в каждом языке → как это называют на стройке.
 */
const TERMS: Record<Lang, [string, string]>[] = [
  { ka: ['მინაპაკეტ', 'მინაპაკეტი'], ru: ['стеклопакет', 'стеклопакет'], en: ['(?:double|triple)[- ]glazed unit|insulated glass', 'double-glazed unit'] },
  { ka: ['ვიტრაჟ', 'ვიტრაჟი'], ru: ['витраж', 'витраж'], en: ['curtain wall', 'curtain wall'] },
  { ka: ['კვანძ', 'კვანძი'], ru: ['уз(?:ел|л)', 'узел'], en: ['(?:construction |junction |connection )detail', 'construction detail'] },
  { ka: ['დგარ', 'დგარი'], ru: ['стойк', 'стойка'], en: ['mullion', 'mullion'] },
  { ka: ['რიგელ', 'რიგელი'], ru: ['ригел', 'ригель'], en: ['transom', 'transom'] },
  { ka: ['არმატურ', 'არმატურა'], ru: ['арматур', 'арматура'], en: ['rebar|reinforcement', 'rebar'] },
  { ka: ['ყალიბ', 'ყალიბი'], ru: ['опалубк', 'опалубка'], en: ['formwork', 'formwork'] },
  { ka: ['ხარაჩო', 'ხარაჩო'], ru: ['(?:строительн\\p{L}* )?лес(?:а|ов|ам|ами|ах)', 'строительные леса'], en: ['scaffold', 'scaffolding'] },
  { ka: ['თაბაშირმუყაო', 'თაბაშირმუყაო'], ru: ['гипсокартон', 'гипсокартон'], en: ['drywall|plasterboard', 'drywall'] },
  { ka: ['თბოიზოლაცი', 'თბოიზოლაცია'], ru: ['утеплител|теплоизоляц', 'утеплитель'], en: ['(?:thermal )?insulation|mineral wool', 'thermal insulation'] },
  { ka: ['ჰიდროიზოლაცი', 'ჰიდროიზოლაცია'], ru: ['гидроизоляц', 'гидроизоляция'], en: ['waterproofing', 'waterproofing'] },
  { ka: ['მოჭიმვ', 'მოჭიმვა'], ru: ['стяжк', 'стяжка'], en: ['screed', 'screed'] },
  { ka: ['სახურავ', 'სახურავი'], ru: ['кровл', 'кровля'], en: ['roofing', 'roofing'] },
  { ka: ['ამწე', 'ამწე'], ru: ['(?:автомобильн\\p{L}* |башенн\\p{L}* )?(?:авто)?кран(?!\\p{L}*щик)', 'кран'], en: ['crane', 'crane'] },
  { ka: ['ნახაზ', 'ნახაზი'], ru: ['черт[её]ж', 'чертёж'], en: ['(?:shop )?drawings?', 'drawing'] },
  { ka: ['ხარჯთაღრიცხვ', 'ხარჯთაღრიცხვა'], ru: ['смет', 'смета'], en: ['cost estimate|bill of quantities', 'cost estimate'] },
  { ka: ['მიღება-ჩაბარების აქტ', 'მიღება-ჩაბარების აქტი'], ru: ['акт\\p{L}* при[её]м\\p{L}*[- ](?:передач|сдач)', 'акт приёма-передачи'], en: ['acceptance certificate|handover certificate', 'acceptance certificate'] },
  { ka: ['ინვოის', 'ინვოისი'], ru: ['инвойс|сч[её]т(?:а|у|ом|е|ов)?(?!\\p{L})', 'счёт'], en: ['invoice', 'invoice'] },
  { ka: ['სამშენებლო (?:მოედ|ობიექტ)', 'სამშენებლო მოედანი'], ru: ['(?:строительн\\p{L}* )?площадк', 'строительная площадка'], en: ['(?:construction |building |job)?site(?!\\p{L})', 'construction site'] },
  { ka: ['ჩაფხუტ|კასკ', 'ჩაფხუტი'], ru: ['каск(?:а|и|у|ой|ам|ами|ах)?(?!\\p{L})', 'каска'], en: ['(?:hard hat|helmet)', 'hard hat'] },
  { ka: ['კასეტ', 'ფასადის კასეტა'], ru: ['(?:фасадн\\p{L}* )?кассет', 'фасадная кассета'], en: ['(?:fa[cç]ade )?cassette', 'facade cassette'] },
  { ka: ['კრონშტეინ', 'კრონშტეინი'], ru: ['кронштейн', 'кронштейн'], en: ['bracket', 'bracket'] },
  { ka: ['ფასდაკლებ', 'ფასდაკლება'], ru: ['скидк', 'скидка'], en: ['discount', 'discount'] },
  { ka: ['დღგ', 'დღგ'], ru: ['ндс', 'НДС'], en: ['vat(?!\\p{L})', 'VAT'] },
  { ka: ['ავანს', 'ავანსი'], ru: ['аванс|предоплат', 'аванс'], en: ['advance payment|prepayment', 'advance payment'] },
  { ka: ['დამკვეთ', 'დამკვეთი'], ru: ['заказчик', 'заказчик'], en: ['(?:the )?(?:client|employer)(?!\\p{L})', 'client'] },
  { ka: ['ქვეკონტრაქტორ', 'ქვეკონტრაქტორი'], ru: ['субподрядчик', 'субподрядчик'], en: ['subcontractor', 'subcontractor'] },
  { ka: ['(?:გენერალურ\\p{L}* )?კონტრაქტორ', 'კონტრაქტორი'], ru: ['(?:ген)?подрядчик', 'подрядчик'], en: ['(?:general )?contractor', 'contractor'] },
]
/** Термины этого куска: «კვანძი = узел» */
export const termsFor = (text: string, from: Lang, to: Lang): string[] =>
  TERMS.filter((t) => new RegExp(`(?<!\\p{L})(?:${t[from][0]})`, 'iu').test(text)).map((t) => `${t[from][1]} = ${t[to][1]}`)

const NUMBER = /\d+(?:[ \u00a0\u202f.,'’]\d{3}(?!\d))*(?:[.,]\d+)?/g
const value = (s: string) => {
  const plain = s.replace(/[ \u00a0\u202f'’]/g, '')
  // 22,500.00 и 22.500,00 — деление на тысячи; 1.5 и 1,5 — дробь
  const whole = /^\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?$/.test(plain) ? plain.replace(/[.,](?=\d{3}(?:\D|$))/g, '') : plain
  return Number(whole.replace(',', '.'))
}
const isDay = (s: string) => /^(\d{1,2})[.,/](\d{1,2})$/.test(s) && s.split(/[.,/]/).some((n) => Number(n) >= 1 && Number(n) <= 12)

/** Числа письма, которых нет в переводе, и лишние числа перевода: человек сверит их сам */
export function numbersOff(source: string, translated: string): string[] {
  const read = (s: string) => [...s.matchAll(NUMBER)].map((m) => ({ raw: m[0], n: value(m[0]) })).filter((x) => x.n !== 0)
  const [was, now] = [read(source), read(translated)]
  const has = (list: { raw: string; n: number }[], x: { raw: string; n: number }) =>
    list.some((y) => y.n === x.n) || (isDay(x.raw) && x.raw.split(/[.,/]/).some((p) => list.some((y) => y.n === Number(p)))) || list.some((y) => isDay(y.raw) && y.raw.split(/[.,/]/).some((p) => Number(p) === x.n))
  const lost = was.filter((x) => !has(now, x))
  const extra = now.filter((x) => !has(was, x))
  // «3 дня» → «три дня» — не ошибка; «3» → «5» — ошибка: появилось лишнее число
  const off = [...lost.filter((x) => x.n > 10 || extra.length > 0), ...extra.filter((x) => x.n > 12)].map((x) => x.raw)
  return [...new Set([...off, ...swapped(source, translated)])]
}

/** «05.01.2027» → «01/05/2027»: цифры те же, а прочтут 1 мая. Такая дата в переводе — ошибка */
function swapped(source: string, translated: string): string[] {
  const dates = (s: string) => [...s.matchAll(/(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/g)].map((m) => ({ raw: m[0], a: Number(m[1]), b: Number(m[2]) }))
  const was = dates(source)
  return dates(translated)
    .filter((t) => t.a !== t.b && !was.some((s) => s.a === t.a && s.b === t.b) && was.some((s) => s.a === t.b && s.b === t.a))
    .map((t) => t.raw)
}

/** Маленькая модель иногда вставляет слово чужим письмом («კაბელის 교체»): знаки, которых нет ни в письме, ни в наших языках */
const ALIEN = /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}\p{Script=Armenian}]/gu
export const alien = (source: string, translated: string): boolean => (translated.match(ALIEN) ?? []).some((c) => !source.includes(c))

/** «Переведи это письмо на грузинский»; null — просят не перевод */
export function wantsTranslation(question: string, fallback: Lang): Lang | null {
  if (!/(?<!\p{L})перев(?:ед(?:и|ите|ёшь|ешь)|ести|од(?:и|ите)?(?= (?:этого )?(?:письм|текст|на )))|თარგმნ|translat/iu.test(question)) return null
  if (/денежн|банковск|платеж|платёж|оплат|деньг|გადარიცხვ/iu.test(question)) return null
  if (/груз|ქართულ|georgian/iu.test(question)) return 'ka'
  if (/русск|რუსულ|russian/iu.test(question)) return 'ru'
  if (/англ|ინგლისურ|english/iu.test(question)) return 'en'
  return fallback
}
