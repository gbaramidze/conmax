import assert from 'node:assert/strict'
import { test } from 'node:test'
import { forModel, mainRecord } from '../compact.ts'

test('даты и состояния человеческие, ссылок нет', () => {
  const r = forModel('my_tasks', { total: 1, offset: 0, items: [{ key: 'ZK7-T-6', link: '/x', due_date: '2026-10-27', status_category: 'todo', overdue: true }] }, 'ru', {}) as any
  assert.deepEqual(r.items[0], { key: 'ZK7-T-6', due_date: '27.10.2026', status: 'не начата', overdue: true })
  assert.equal(r.total, 1)
  assert.equal('offset' in r, false)
})

test('неполный список назван неполным', () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ key: `ZK7-T-${i}` }))
  const r = forModel('search_tasks', { total: 16, items }, 'ru', {}) as any
  assert.equal(r.total, 16)
  assert.match(r.list_note, /10 of 16/)
})

test('ближайшее совещание отдельно от остальных', () => {
  const items = [
    { key: 'ZK7-M-23', when: '2026-12-29 12:00', title: 'Планёрка по графику', facilitator: 'გიორგი ბარამიძე', status: 'scheduled' },
    { key: 'ZK7-M-24', when: '2026-12-30 12:00', title: 'Планёрка по графику', facilitator: 'გიორგი ბარამიძე', status: 'scheduled' },
  ]
  const r = forModel('meetings', { shown: 'upcoming', total: 12, items }, 'ru', { when: 'upcoming' }) as any
  assert.equal(r.main.when, '29.12.2026 12:00')
  assert.equal(r.main.facilitator, 'გიორგი ბარამიძე')
  assert.deepEqual(r.later, [{ key: 'ZK7-M-24', when: '30.12.2026 12:00', title: 'Планёрка по графику' }])
  assert.equal('items' in r, false)
})

test('главную запись выбирает код', () => {
  const tasks = { total: 40, items: [
    { key: 'ZK7-T-3', title: 'Проверить леса', due_date: '2026-10-21', overdue: true, status_category: 'todo' },
    { key: 'ZK7-A-1', title: 'Согласовать пересменку', due_date: '2026-10-27', overdue: true, status_category: 'todo' }] }
  const r = forModel('search_tasks', tasks, 'ru', {}) as any
  assert.equal(r.main.key, 'ZK7-T-3')
  assert.match(r.main_is, /oldest overdue/)
  assert.deepEqual(mainRecord('search_tasks', tasks, {})?.record, tasks.items[0])

  const works = { total: 3, items: [
    { name: 'Стеклопакеты', late: true, is_critical: false, finish_date: '2026-03-13' },
    { name: 'Монолит F04', late: true, is_critical: true, finish_date: '2026-11-30' },
    { name: 'Кладка F05', late: true, is_critical: true, finish_date: '2026-12-24' }] }
  const w = forModel('schedule', works, 'ru', {}) as any
  assert.equal(w.main.name, 'Монолит F04')
  assert.equal(w.late_and_critical, 2)
  assert.equal(mainRecord('schedule', { ...works, total: 90 }, {}), null, 'по части графика главную работу не назвать')
  assert.equal(mainRecord('contractors', { items: [{ company: 'А', overdue_tasks: 0 }] }, {}), null)
})

test('модели — не больше 10 строк', () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ key: `ZK7-T-${i}`, title: `Т ${i}` }))
  const r = forModel('search_tasks', { total: 30, items }, 'ru', {}) as any
  assert.equal(r.items.length, 10)
  assert.match(r.list_note, /10 of 30/)
})
