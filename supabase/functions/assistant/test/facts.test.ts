// node --test supabase/functions/assistant/test/*.test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkPhrase, wrongMain, wrongState } from '../facts.ts'

const tasks = {
  total: 3, overdue_total: 3, today: '2026-12-28', shown_status: 'overdue',
  items: [
    { key: 'ZK7-T-3', title: 'Проверить леса на 5 этаже', place: 'Этаж 5', due_date: '2026-10-21', assignee: 'Михаил Мастеров' },
    { key: 'ZK7-P-4', title: 'Трещина в плите перекрытия, ось Г/5', place: 'Корпус 2', due_date: '2026-10-24', assignee: 'Михаил Мастеров' },
    { key: 'ZK7-A-1', title: 'Согласовать пересменку бетононасоса', place: null, due_date: '2026-10-27', assignee: 'Михаил Мастеров' },
  ],
}
const meetings = { total: 12, items: [{ key: 'ZK7-M-23', title: 'Планёрка по графику', when: '2026-12-29 12:00', duration_min: 60, facilitator: 'გიორგი ბარამიძე' }] }
const works = { total: 16, items: [{ name: 'Армирование перекрытия', percent_complete: 32.27, finish_date: '2026-03-13' }, { name: 'Кладка стен — F01 Этаж 1', percent_complete: 20 }] }

const good = (name: string, text: string, data: unknown, extra: string[] = []) => test(`да: ${name}`, () => assert.equal(checkPhrase(text, [data], extra), true))
const bad = (name: string, text: string, data: unknown, extra: string[] = []) => test(`нет: ${name}`, () => assert.equal(checkPhrase(text, [data], extra), false))

good('число и дата цифрами', 'У Михаила Мастерова 3 просроченные задачи, самая старая ждёт с 21.10.2026.', tasks)
good('дата словами', 'Самая старая задача ждёт с 21 октября.', tasks)
good('дата и время', 'Ближайшее совещание «Планёрка по графику» 29.12.2026 в 12:00.', meetings)
good('дата по-грузински', 'შემდეგი შეხვედრა 29 დეკემბერს, 12:00 საათზე გაიმართება.', meetings)
good('дата по-английски', 'The next meeting is on December 29, 2026 at 12:00.', meetings)
good('номер и название', 'Самая старая: ZK7-T-3 «Проверить леса на 5 этаже».', tasks)
good('этаж в другом падеже', 'Задача ZK7-T-3 на 5 этаже просрочена.', tasks)
good('процент округлён', 'Армирование перекрытия готово на 32%.', works)
good('процент точно', 'Армирование перекрытия готово на 32,27 %.', works)
good('без чисел', 'Просроченных задач нет.', { total: 0, items: [] })
good('число из вопроса', 'На 7 этаже ничего не найдено.', { total: 0, items: [] }, ['что на 7 этаже?'])
good('число строк в списке', 'В списке 2 работы.', works)

bad('чужой номер задачи', 'Просрочена задача ZK7-T-99.', tasks)
bad('диапазон дат', 'Совещание пройдёт 29–30 декабря.', meetings)
bad('другая дата', 'Совещание пройдёт 30.12.2026.', meetings)
bad('дата словами с другим днём', 'Совещание 28 декабря.', meetings)
bad('другое время', 'Совещание 29.12.2026 в 14:00.', meetings)
bad('посчитала дни сама', 'Задача ZK7-T-3 просрочена на 68 дней.', tasks)
bad('другое количество', 'У Михаила Мастерова 4 просроченные задачи.', tasks)
bad('число из названия — не количество', 'У Михаила Мастерова 5 просроченных задач.', tasks)
bad('выдуманное название в кавычках', 'Просрочена задача «Залить крышу».', tasks)
bad('другой процент', 'Армирование перекрытия готово на 35%.', works)

test('самой старой можно назвать только ту запись, что выбрал код', () => {
  const main = tasks.items[0]
  assert.equal(wrongMain('Самая старая — ZK7-A-1.', tasks.items, main), true)
  assert.equal(wrongMain('Самая старая — «Согласовать пересменку бетононасоса».', tasks.items, main), true)
  assert.equal(wrongMain('Самая старая — ZK7-T-3.', tasks.items, main), false)
  assert.equal(wrongMain('Среди них «Согласовать пересменку бетононасоса».', tasks.items, main), false)
  assert.equal(wrongMain('ყველაზე ძველია ZK7-P-4.', tasks.items, main), true)
  assert.equal(wrongMain('Самая старая — ZK7-A-1.', tasks.items, null), true)
})

test('состояние, которого нет в списке, не утверждается', () => {
  const soon = [{ name: 'Каркас готов', late: false }]
  assert.equal(wrongState('გრაფიკს ჩამორჩება 1 სამუშაო.', soon), true)
  assert.equal(wrongState('Отстаёт 1 работа.', soon), true)
  assert.equal(wrongState('Скоро начнётся 1 работа.', soon), false)
  assert.equal(wrongState('Это «Устранить отставание по кладке».', soon), false)
  assert.equal(wrongState('Просроченных задач: 1.', [{ key: 'ZK7-T-3', overdue: true }]), false)
  assert.equal(wrongState('Просроченных задач нет.', []), false)
})

test('слово из букв двух алфавитов не проходит', () => {
  assert.equal(checkPhrase('Dарья Чертёжкина is responsible for it.', [{ assignee: 'Дарья Чертёжкина' }], []), false)
  assert.equal(checkPhrase('დავალებაზე მუშაობს Дарья Чертёжкина.', [{ assignee: 'Дарья Чертёжкина' }], []), true)
})
