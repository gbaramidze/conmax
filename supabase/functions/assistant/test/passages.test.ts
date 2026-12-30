import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aboutDocs, aboutFiles, aboutOpenDoc, best, passagesOf, portions, scanned, wantsList, wantsSummary, wordsAsked } from '../passages.ts'
import { weight } from '../letters.ts'

const page = (n: number, extra = '') => `Раздел ${n}. ${'Подрядчик выполняет работы по графику и сдаёт их заказчику. '.repeat(12)}${extra}`

test('документ режется на места с номером страницы', () => {
  const list = passagesOf([page(1), page(2, 'Штраф 0,1 % за каждый день просрочки.'), ''], 0)
  assert.ok(list.length >= 2 && list.every((p) => weight(p.text) <= 420))
  assert.equal(list.find((p) => /Штраф/.test(p.text))?.page, 2)
  assert.equal(passagesOf(['одна строка'], 3, false)[0].page, null) // страниц в тексте нет — номер не выдумываем
  assert.equal(list.at(-1)?.doc, 0)
})

test('из длинного текста берутся места со словами вопроса, в порядке документа', () => {
  const list = passagesOf([page(1), page(2, 'Штраф 0,1 % за каждый день просрочки.'), page(3), page(4, 'Аванс 30 % перечисляется в течение 5 дней.')], 0)
  const got = best(list, ['штраф', 'просрочка'], 500)
  assert.ok(got.some((p) => /Штраф/.test(p.text)) && weight(got.map((p) => p.text).join('')) <= 500)
  const two = best(list, ['аванс', 'штрафы'], 900)
  const at = (re: RegExp) => two.findIndex((p) => re.test(p.text))
  assert.ok(at(/Штраф/) >= 0 && at(/Штраф/) < at(/Аванс/))
  assert.deepEqual(best(list, ['кирпич'], 500), []) // ничего похожего — ничего
  assert.equal(best(list.slice(0, 1), ['кирпич'], 5000).length, 1) // короткий текст отдаётся целиком
})

test('слова вопроса на другом языке не мешают: ищут и подсказки модели, и числа', () => {
  const list = passagesOf(['Fire rating of doors is EI 60.', 'Cable CAT6A for data.', 'Paint RAL 9010.'].map((s) => `${s} ${'Other text here. '.repeat(40)}`), 0)
  assert.match(best(list, wordsAsked('Какой огнестойкостью должны быть двери EI 60?', ['fire rating', 'doors']), 300)[0].text, /EI 60/)
  assert.match(best(list, wordsAsked('Где RAL 9010?', []), 300)[0].text, /RAL 9010/)
})

test('скан узнаётся по пустым страницам', () => {
  assert.equal(scanned(['', ' ', '2']), true)
  assert.equal(scanned(['Договор № 12 о поставке бетона, стороны договорились о следующем: ' + 'текст '.repeat(20)]), false)
  assert.equal(scanned(['', '', '', 'Подпись']), true)
})

test('длинный документ пересказывается частями', () => {
  const list = passagesOf(Array.from({ length: 30 }, (_, i) => page(i + 1)), 0)
  const parts = portions(list, 1200)
  assert.ok(parts.length > 3 && parts.every((p) => weight(p.map((x) => x.text).join('\n')) <= 1250))
  assert.equal(parts.flat().length, list.length)
})

test('вопрос о вложении и о документах проекта', () => {
  for (const q of ['Какая сумма в договоре во вложении?', 'О чём этот файл?', 'Что в прикреплённом счёте?', 'რა წერია დანართში?', 'What is in the attachment?']) assert.equal(aboutFiles(q), true, q)
  for (const q of ['Что пишет Беридзе?', 'Когда привезут бетон?']) assert.equal(aboutFiles(q), false, q)
  for (const q of ['Что в документах сказано про витражи?', 'Найди спецификацию на двери', 'Какой кабель требует стандарт?', 'რა წერია სპეციფიკაციაში კარების შესახებ?', 'What does the specification say about paint?', 'Есть ли у нас договор на лифты?'])
    assert.equal(aboutDocs(q), true, q)
  for (const q of ['Какие задачи просрочены?', 'Что мне сделать по документам?', 'Задача «Подписать договор» в каком статусе?', 'Кто занимается исполнительной документацией?']) assert.equal(aboutDocs(q), false, q)
  assert.equal(aboutOpenDoc('О чём этот документ?'), true)
  assert.equal(aboutOpenDoc('Какие документы есть по фасаду?'), false)
})

test('пересказ, поиск документа или вопрос', () => {
  for (const q of ['О чём этот документ?', 'Кратко: стандарт по кабелям', 'Перескажи спецификацию', 'რაზეა ეს დოკუმენტი?', 'Summarize this file', 'What is this document about?', 'Что в этом файле?']) assert.equal(wantsSummary(q), true, q)
  for (const q of ['Что в стандарте сказано о кабеле?', 'Какой кабель нужен по стандарту?', 'What does the standard say about cables?', 'რა წერია სტანდარტში კაბელის შესახებ?', 'О чём говорит пункт 3 договора?']) assert.equal(wantsSummary(q), false, q)
  for (const q of ['Найди спецификацию на двери', 'Какие документы есть по CCTV?', 'Есть ли у нас договор на лифты?', 'Which documents mention UPS?', 'მოძებნე დოკუმენტი სახანძრო სისტემაზე']) assert.equal(wantsList(q), true, q)
  for (const q of ['Какой кабель требует стандарт?', 'Есть ли в стандарте требования к розеткам?', 'What does the standard require?']) assert.equal(wantsList(q), false, q)
})
