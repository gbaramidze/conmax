import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addressedTo, automatic, boxOf, gendered, greeting, related, settle, type Thing, type Topic, topicsOf, wantsTriage } from '../advice-rules.ts'

const me = { name: 'Пётр Петров', mailbox: 'petrov@firm.ge' }
const a = (name: string, address: string) => ({ name, address })

test('кому пришло письмо, решают адреса, а не модель', () => {
  assert.equal(boxOf(me.mailbox, [a('Пётр', 'Petrov@firm.ge')], []), 'to')
  assert.equal(boxOf(me.mailbox, [a('Фёдор', 'f@firm.ge')], [a('Пётр', 'petrov@firm.ge')]), 'cc')
  assert.equal(boxOf(me.mailbox, [a('Все', 'all@firm.ge')], []), 'list')
  assert.equal(boxOf(null, [a('Все', 'all@firm.ge')], []), 'to') // адрес ящика неизвестен: не выдумываем
})

test('обращение по имени: к читателю, к другому или ни к кому', () => {
  const people = ['Пётр Петров', 'Фёдор Прорабов']
  assert.equal(addressedTo('Фёдор, пришлите, пожалуйста, фото.', me.name, people), 'other')
  assert.equal(addressedTo('Добрый день, Пётр! Высылаю узел.', me.name, people), 'reader')
  assert.equal(addressedTo('გამარჯობა ფიოდორ! მზად ვართ.', 'Фёдор Прорабов', people), 'reader')
  assert.equal(addressedTo('Hi Petr, could you confirm?', me.name, people), 'reader')
  assert.equal(addressedTo('Уважаемые коллеги! Направляем счёт.', me.name, people), null)
  assert.equal(addressedTo('Пётр и Фёдор, посмотрите оба.', me.name, people), 'reader')
  assert.equal(addressedTo('Счёт передал Фёдор вчера вечером, всё в порядке.', me.name, people), null) // имя в тексте — не обращение
})

test('нужно ли действие человека, решают адреса, обращение и должность', () => {
  const base = { kind: 'request' as const, topic: 'design' as const, todo: 1, box: 'to' as const, addressed: null, topics: ['design', 'documents'] as Topic[] }
  const is = (x: Partial<Parameters<typeof settle>[0]>, verdict: string, reason: string) => assert.deepEqual(settle({ ...base, ...x }), { verdict, reason })
  is({}, 'act', 'mine')
  is({ topic: 'money' }, 'other', 'topic_other')
  is({ topic: 'money', addressed: 'reader' }, 'act', 'named') // к человеку обратились по имени — письмо его, о чём бы ни было
  is({ topic: 'money', topics: null }, 'act', 'personal') // должность не подсказывает — чужим не называем
  is({ addressed: 'other' }, 'other', 'named_other')
  is({ box: 'cc' }, 'know', 'copy')
  is({ box: 'cc', topic: 'money' }, 'other', 'copy')
  is({ box: 'list', topic: 'staff' }, 'act', 'everyone')
  is({ todo: 0 }, 'know', 'info')
  is({ todo: 0, kind: 'information' }, 'know', 'info')
  is({ kind: 'information' }, 'act', 'mine') // просьба выписана — это просьба
  is({ todo: 0, kind: 'thanks' }, 'skip', 'thanks')
  is({ kind: 'advertising' }, 'skip', 'ad')
  is({ todo: 0, kind: 'automatic' }, 'skip', 'auto')
})

test('рассылки и уведомления узнаёт код', () => {
  assert.equal(automatic('news@shop.ge', 'Скидки 30 %. Отписаться от рассылки.'), true)
  assert.equal(automatic('noreply@backup.example', 'Backup completed'), true)
  assert.equal(automatic('noreply@portal.ge', 'Просим подтвердить заявку до 30.12.2026'), false)
  assert.equal(automatic('a.sokolova@proekt.ge', 'Высылаю узел на согласование'), false)
})

test('чьё это дело: должность и «Чем я занимаюсь»', () => {
  assert.deepEqual(topicsOf('ПТО', ''), ['design', 'documents'])
  assert.deepEqual(topicsOf('Экономист', ''), ['money', 'contract'])
  assert.deepEqual(topicsOf('Специалист по ОТ', ''), ['safety'])
  assert.ok(topicsOf('Финансовый директор', '')!.includes('money') && !topicsOf('Финансовый директор', '')!.includes('safety'))
  assert.ok(topicsOf('Chief Electrical Engineer', '')!.includes('works'))
  assert.ok(topicsOf('Руководитель закупок', '')!.includes('purchase') && !topicsOf('Руководитель закупок', '')!.includes('design'))
  assert.ok(topicsOf('Руководитель проекта', '')!.includes('money'))
  assert.equal(topicsOf('Наблюдатель', ''), null)
  assert.equal(topicsOf(null, ''), null)
  assert.deepEqual(topicsOf('Наблюдатель', 'Проверяю счета и акты сверки'), ['money'])
  assert.ok(topicsOf('ПТО', 'Ещё принимаю бетон, приёмка бетона')!.includes('delivery'))
  assert.ok(!topicsOf('Руководитель проекта', 'Веду корпус 2, не занимаюсь счетами и оплатой')!.includes('money'))
  assert.ok(topicsOf('პრორაბი', '')!.includes('works'))
})

test('связанные дела находит код: по номеру или по словам названия', () => {
  const t = (key: string, title: string, more: Partial<Thing> = {}): Thing => ({ kind: 'task', key, title, project: 'ZK7', place: null, status: 'todo', due: null, mine: true, link: `/${key}`, ...more })
  const things = [t('ZK7-T-1', 'Согласовать узел витража, корпус 2'), t('ZK7-T-2', 'Проверить геодезическую съёмку плиты'), t('ZK7-T-3', 'Залить фундаментную плиту корпуса 2'), t('ZK7-T-4', 'Test 2'), t('ZK7-T-5', 'Принять арматуру у поставщика', { mine: false })]
  assert.deepEqual(related('Узел витража, корпус 2', 'Высылаю исправленный узел витража, нужен ответ', things).map((x) => x.key), ['ZK7-T-1'])
  assert.deepEqual(related('Вопрос', 'Когда закроете ZK7-T-2?', things).map((x) => x.key), ['ZK7-T-2'])
  assert.deepEqual(related('Скидки', 'Только сегодня скидки на инструмент', things), [])
  assert.deepEqual(related('არმატურა', 'არმატურა მოვა ხვალ', things), []) // одного общего слова мало
  assert.deepEqual(related('RE: арматура', 'Поставщик привезёт её завтра', things).map((x) => x.key), ['ZK7-T-5'])
  assert.deepEqual(related('RE: test', 'test 2', things), []) // «Test 2» — не тема
})

test('«разбери почту» — отдельная просьба', () => {
  for (const q of ['Разбери почту за сегодня', 'разбери мои письма', 'На какие письма мне нужно ответить?', 'დაახარისხე დღევანდელი ფოსტა', 'რომელ წერილებს უნდა ვუპასუხო?', 'Sort my mail for today', 'Which letters do I need to answer?']) assert.equal(wantsTriage(q), true, q)
  for (const q of ['Что важного в почте за сегодня?', 'Что пишет Беридзе?', 'Покажи письма за неделю', 'Разбери по задачам, что просрочено']) assert.equal(wantsTriage(q), false, q)
})

test('род пишущего в черновике', () => {
  assert.equal(gendered('Добрый день! Я согласен, пришлю фото вечером.', 'ru'), true)
  assert.equal(gendered('Анна, получила узел, спасибо.', 'ru'), true)
  assert.equal(gendered('Анна, добрый день! Подтверждаю согласование узла.', 'ru'), false)
  assert.equal(gendered('I agree', 'en'), false)
})

test('приветствие составляет код: имя только человека и только теми же буквами', () => {
  assert.equal(greeting('Анна Соколова', 'ru'), 'Анна, здравствуйте!')
  assert.equal(greeting('Mark Lewis', 'en'), 'Hello Mark,')
  assert.equal(greeting('გიორგი ბერიძე', 'ka'), 'გამარჯობა, გიორგი!')
  assert.equal(greeting('გიორგი ბერიძე', 'ru'), 'Здравствуйте!')
  assert.equal(greeting('Mark Lewis', 'ka'), 'გამარჯობა!')
  assert.equal(greeting('Инспекция труда', 'ru'), 'Здравствуйте!')
  assert.equal(greeting('Tech Supply LLC', 'en'), 'Hello,')
  assert.equal(greeting('Tech Supply', 'en', 'sales@techsupply.example'), 'Hello,') // имени нет в адресе — может быть фирма
  assert.equal(greeting('Mark Lewis', 'en', 'm.lewis@northbridge.example'), 'Hello Mark,')
  assert.equal(greeting('Стройснаб', 'ru'), 'Здравствуйте!')
  assert.equal(greeting('შრომის ინსპექცია', 'ka'), 'გამარჯობა!')
  assert.equal(greeting('', 'en'), 'Hello,')
})
