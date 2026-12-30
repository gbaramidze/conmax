import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aboutSelf, cleanAnswer, contextLine, langOf, rightLanguage, rightScope } from '../prompt.ts'

test('язык по буквам вопроса', () => {
  assert.equal(langOf('Что у меня просрочено?'), 'ru')
  assert.equal(langOf('რა მაქვს ვადაგადაცილებული?'), 'ka')
  assert.equal(langOf('What is overdue in ZK7?'), 'en')
  assert.equal(langOf('ZK7-T-2 რატომ არის დაბლოკილი? Согласовать'), 'ka')
})

test('служебные хвосты и списки убираются', () => {
  assert.equal(cleanAnswer('У вас 4 задачи.\n\nReply language: Russian.', true), 'У вас 4 задачи.')
  assert.equal(cleanAnswer('У вас **4** задачи:\n\n1. **ZK7-T-9** — график\n2. ZK7-T-6', true), 'У вас 4 задачи.')
  assert.equal(cleanAnswer('Есть 2 варианта:\n- первый\n- второй', false), 'Есть 2 варианта:\n- первый\n- второй')
  assert.equal(cleanAnswer('[Context: today] Задач нет.', true), 'Задач нет.')
  assert.equal(cleanAnswer('Первое предложение. Второе оборва', true, true), 'Первое предложение.')
})

test('ответ на другом языке замечен', () => {
  assert.equal(rightLanguage('У вас 4 задачи.', 'ka'), false)
  assert.equal(rightLanguage('თქვენ გაქვთ 4 დავალება: «Согласовать график»', 'ka'), true)
  assert.equal(rightLanguage('У вас 4 задачи.', 'ru'), true)
  assert.equal(rightLanguage('You have 4 tasks, for example «Согласовать график бетононасоса».', 'en'), true)
  assert.equal(rightLanguage('У вас 4 задачи.', 'en'), false)
})

test('подсказка об открытом проекте', () => {
  const line = contextLine({ today: '2026-12-28', name: 'Фёдор Прорабов', open: 'ZK7', projects: [{ project: 'ZK7', name: 'ЖК «Заречный-7»' }], lang: 'ka' })
  assert.match(line, /28\.12\.2026/)
  assert.match(line, /Monday/)
  assert.match(line, /ZK7/)
  assert.match(line, /Georgian/)
})

test('«мои» или «все» решает код', () => {
  for (const q of ['Что у меня просрочено?', 'Мои задачи на сегодня', 'Что мне делать завтра?', 'What do I have today?', 'show me my tasks', 'რა მაქვს დღეს გასაკეთებელი?', 'ჩემი დავალებები', 'რა უნდა გავაკეთო დღეს?'])
    assert.equal(aboutSelf(q), true, q)
  for (const q of ['Какие задачи просрочены?', 'Покажи мне просроченные задачи', 'Скажите мне, что заблокировано', 'Show me blocked tasks', 'რომელი დავალებებია ვადაგადაცილებული?', 'მაჩვენე ვადაგადაცილებული დავალებები', 'Что просрочено у Мастерова?'])
    assert.equal(aboutSelf(q), false, q)
})

test('задачи: чужое не подменяется своим', () => {
  assert.deepEqual(rightScope('my_tasks', { project: 'ZK7', overdue_only: true }, 'Какие задачи просрочены?', []), { name: 'search_tasks', args: { project: 'ZK7', status: 'overdue' } })
  assert.deepEqual(rightScope('my_tasks', { project: 'ZK7' }, 'Какие есть задачи?', []), { name: 'search_tasks', args: { project: 'ZK7', status: 'open' } })
  assert.deepEqual(rightScope('search_tasks', { project: 'ZK7', assignee: 'ZK7-P-4' }, 'ვინ მუშაობს დავალებაზე ZK7-P-4?', []), { name: 'task', args: { key: 'ZK7-P-4', project: 'ZK7' } })
  assert.deepEqual(rightScope('search_tasks', { project: 'ZK7', assignee: 'Охранов' }, 'Задачи Охранова', []), { name: 'search_tasks', args: { project: 'ZK7', assignee: 'Охранов' } })
  assert.deepEqual(rightScope('my_tasks', { project: 'ZK7' }, 'Мои задачи', []), { name: 'my_tasks', args: { project: 'ZK7' } })
  assert.deepEqual(rightScope('my_tasks', {}, 'Какие задачи просрочены?', []), { name: 'my_tasks', args: {} }, 'без проекта искать негде')
  assert.deepEqual(rightScope('my_tasks', { project: 'ZK7', overdue_only: true }, 'А просроченные?', ['Мои задачи']), { name: 'my_tasks', args: { project: 'ZK7', overdue_only: true } }, 'продолжение разговора о своих')
  assert.deepEqual(rightScope('search_tasks', { project: 'ZK7', status: 'blocked' }, 'Что у меня заблокировано?', []), { name: 'search_tasks', args: { project: 'ZK7', status: 'blocked', assignee: 'me' } })
  assert.deepEqual(rightScope('search_tasks', { project: 'ZK7', assignee: 'Мастеров' }, 'Что у Мастерова из моих поручений?', []), { name: 'search_tasks', args: { project: 'ZK7', assignee: 'Мастеров' } })
})

test('«адресованные мне» — только если человек спросил о себе', () => {
  assert.deepEqual(rightScope('field_notes', { project: 'ZK7', to_me: true }, 'არის თუ არა ღია შენიშვნები ობიექტზე?', []).args, { project: 'ZK7' })
  assert.deepEqual(rightScope('field_notes', { project: 'ZK7', to_me: true }, 'Какие заметки адресованы мне?', []).args, { project: 'ZK7', to_me: true })
  assert.deepEqual(rightScope('purchase_requests', { show: 'waiting_me' }, 'Какие заявки сейчас открыты?', []).args, { show: 'active' })
  assert.deepEqual(rightScope('purchase_requests', { show: 'waiting_me' }, 'Are there any purchase requests waiting for me?', []).args, { show: 'waiting_me' })
})
