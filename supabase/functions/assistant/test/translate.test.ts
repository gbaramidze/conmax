import assert from 'node:assert/strict'
import { test } from 'node:test'
import { weight } from '../letters.ts'
import { alien, numbersOff, pieces, scriptOf, termsFor, wantsTranslation } from '../translate.ts'

test('язык письма — по буквам, подпись на другом языке не мешает', () => {
  assert.equal(scriptOf('გიგზავნით ინვოისს № 2231. Best regards'), 'ka')
  assert.equal(scriptOf('Добрый день! Готовы привезти бетон. Tech Supply'), 'ru')
  assert.equal(scriptOf('Dear colleagues, we offer mineral wool'), 'en')
  assert.equal(scriptOf('14 800 — 40'), null)
})

test('куски собираются обратно в то же письмо и не больше предела', () => {
  const long = 'Первое предложение абзаца. Второе предложение абзаца! Третье, подлиннее, про бетон? '.repeat(6).trim()
  const text = `Добрый день!\n\n${long}\n\nСтрока 1\nСтрока 2`
  const parts = pieces(text, 60)
  assert.ok(parts.length > 3)
  assert.ok(parts.every((p) => weight(p.text) <= 60))
  assert.equal(parts.map((p) => p.gap + p.text).join(''), text)
  assert.equal(pieces(text, 5000).length, 1)
  assert.deepEqual(pieces('', 60), [])
  const solid = 'а'.repeat(500)
  assert.equal(pieces(solid, 60).map((p) => p.text).join(''), solid)
})

test('термины — только те, что есть в письме, и на нужном языке', () => {
  assert.deepEqual(termsFor('გიგზავნით ინვოისს მინაპაკეტებზე, დღგ-ს ჩათვლით', 'ka', 'ru'), ['მინაპაკეტი = стеклопакет', 'ინვოისი = счёт', 'დღგ = НДС'])
  assert.deepEqual(termsFor('Исправила узел по вашим замечаниям', 'ru', 'en'), ['узел = construction detail'])
  assert.deepEqual(termsFor('Субподрядчик считает расходы', 'ru', 'en'), ['субподрядчик = subcontractor'])
  assert.deepEqual(termsFor('Полесье, счёты и рассчитать', 'ru', 'en'), [])
})

test('числа: разная запись — не ошибка, потеря и подмена — ошибка', () => {
  assert.deepEqual(numbersOff('for 22,500.00 GEL until January 15, 600 m²', 'за 22 500 лари до 15 января, 600 м²'), [])
  assert.deepEqual(numbersOff('48 350 ლარი, 12 იანვარი 2027, 18:00', '48 350 лари, 12 января 2027, 18:00'), [])
  assert.deepEqual(numbersOff('до 05.01.2027', 'until 5 January 2027'), [])
  assert.deepEqual(numbersOff('until January 5', 'до 05.01'), [])
  assert.deepEqual(numbersOff('через 3 дня', 'in three days'), [])
  assert.deepEqual(numbersOff('шаг 1200 вместо 1500', 'a spacing of 1200'), ['1500'])
  assert.deepEqual(numbersOff('сумма 14 800', 'amount 14,300'), ['14 800', '14,300'])
  assert.deepEqual(numbersOff('через 3 дня', 'in 5 days'), ['3'])
  assert.deepEqual(numbersOff('отступ 1,5 м', 'offset 1.5 m'), [])
})

test('слово чужим письмом — ошибка перевода, если его не было в письме', () => {
  assert.equal(alien('Замена кабеля', 'კაბელის 교체'), true)
  assert.equal(alien('Замена кабеля 교체', 'კაბელის 교체'), false)
  assert.equal(alien('Замена кабеля, м²', 'კაბელის შეცვლა, მ² №5 — “ok”'), false)
})

test('просьба перевести', () => {
  assert.equal(wantsTranslation('Переведи это письмо', 'ru'), 'ru')
  assert.equal(wantsTranslation('Переведите письмо на грузинский', 'ru'), 'ka')
  assert.equal(wantsTranslation('წერილი რუსულად მითარგმნე', 'ka'), 'ru')
  assert.equal(wantsTranslation('Translate the letter into English', 'ru'), 'en')
  assert.equal(wantsTranslation('Когда был перевод денег по письму?', 'ru'), null)
  assert.equal(wantsTranslation('О чём это письмо?', 'ru'), null)
})

test('дата с переставленными днём и месяцем — ошибка, та же дата словами — нет', () => {
  assert.deepEqual(numbersOff('до 05.01.2027', 'until 01/05/2027'), ['01/05/2027'])
  assert.deepEqual(numbersOff('29.12.2026 в 14:00', 'on 12/29/2026 at 14:00'), ['12/29/2026'])
  assert.deepEqual(numbersOff('до 05.01.2027', 'until 05.01.2027'), [])
  assert.deepEqual(numbersOff('до 05.01.2027', 'until 05/01/2027'), [])
  assert.deepEqual(numbersOff('с 05.01.2027 по 01.05.2027', 'from 05.01.2027 to 01.05.2027'), [])
})
