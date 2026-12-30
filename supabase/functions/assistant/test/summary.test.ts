import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summaryOf } from '../summary.ts'

const T3 = { key: 'ZK7-T-3', title: 'Проверить леса', due_date: '2026-10-21', overdue: true }
const T5 = { key: 'ZK7-T-5', title: 'Подготовить акт', due_date: '2027-01-20', overdue: false }

test('задачи: сколько и какая главная', () => {
  assert.equal(summaryOf('search_tasks', { total: 22, items: [T3, T5] }, { status: 'overdue' }, 'ru'), 'Просроченных задач: 22. Самая старая — «Проверить леса», срок 21.10.2026.')
  assert.equal(summaryOf('search_tasks', { total: 22, items: [T3, T5] }, { status: 'overdue' }, 'ka'), 'ვადაგადაცილებული დავალება: 22. ყველაზე ძველია «Проверить леса», ვადა 21.10.2026.')
  assert.equal(summaryOf('search_tasks', { total: 22, items: [T3, T5] }, { status: 'overdue' }, 'en'), 'Overdue tasks: 22. The oldest is «Проверить леса», due 21.10.2026.')
  assert.equal(summaryOf('search_tasks', { total: 1, items: [T3] }, { status: 'blocked', assignee: 'Михаил Мастеров' }, 'ru'), 'Заблокированных задач (Михаил Мастеров): 1. Это «Проверить леса», срок 21.10.2026.')
  assert.equal(summaryOf('search_tasks', { total: 2, items: [T3, T5] }, { status: 'done' }, 'ru'), 'Выполненных задач: 2.')
  assert.equal(summaryOf('my_tasks', { total: 0, items: [] }, { overdue_only: true }, 'ru'), 'У вас просроченных задач нет.')
  assert.equal(summaryOf('my_tasks', { total: 0, items: [] }, {}, 'ka'), 'თქვენ არ გაქვთ ღია დავალება.')
  assert.equal(summaryOf('my_tasks', { total: 0, items: [] }, {}, 'en'), 'You have no open tasks.')
})

test('график, совещания, подрядчики', () => {
  const late = { name: 'Монолит F04', late: true, is_critical: true, start_date: '2026-11-23', finish_date: '2026-11-30' }
  assert.equal(summaryOf('schedule', { total: 1, items: [{ name: 'Каркас готов', late: false, is_critical: true, start_date: '2027-01-06', finish_date: '2027-01-06' }] }, { state: 'starting_soon' }, 'ru'), 'Ближайших работ: 1. Это «Каркас готов», начало 06.01.2027.')
  assert.equal(summaryOf('schedule', { total: 2, items: [{ name: 'Кладка', late: true, finish_date: '2026-03-13' }, late] }, { state: 'late' }, 'ru'), 'Отстающих работ: 2. Самая важная — «Монолит F04»: она на критическом пути, срок был 30.11.2026.')
  assert.equal(summaryOf('meetings', { total: 22, items: [{ when: '2026-12-23 13:00', title: 'Планёрка' }, {}] }, { when: 'past' }, 'ru'), 'Прошедших совещаний: 22. Последнее — 23.12.2026 13:00, «Планёрка».')
  assert.equal(summaryOf('contractors', { items: [{ kind: 'client', company: 'ГК Заказчик' }, { kind: 'subcontractor', company: 'МонолитСтрой' }] }, {}, 'ru'), 'Подрядчиков на проекте: 1 — МонолитСтрой.')
  assert.equal(summaryOf('contractors', { items: [{ kind: 'client', company: 'ГК Заказчик' }] }, {}, 'ru'), 'Подрядчиков на проекте нет.')
  assert.equal(summaryOf('inspections', { total: 0, items: [] }, { open_remarks_only: true }, 'ru'), 'Инспекций с открытыми замечаниями нет.')
  assert.equal(summaryOf('task', { key: 'ZK7-T-3' }, {}, 'ru'), null)
})
