import type { Stage } from '@/features/assistant/chat/store'
import type { ErrorCode } from '@/features/assistant/chat/stream'
import { tr } from '@/lib/tr'

const READING: Record<string, string> = {
  my_tasks: tr('Смотрю ваши задачи…'),
  search_tasks: tr('Ищу задачи…'),
  task: tr('Открываю задачу…'),
  place: tr('Смотрю место…'),
  field_notes: tr('Смотрю заметки…'),
  meetings: tr('Смотрю совещания…'),
  meeting: tr('Открываю совещание…'),
  schedule: tr('Смотрю график…'),
  purchase_requests: tr('Смотрю заявки…'),
  inspections: tr('Смотрю инспекции…'),
  work_progress: tr('Смотрю объёмы…'),
  contractors: tr('Смотрю подрядчиков…'),
  mails: tr('Смотрю письма…'),
  mail_main: tr('Выбираю важные письма…'),
  mail: tr('Открываю письмо…'),
  mail_text: tr('Читаю письмо…'),
  mail_marks: tr('Разбираю сроки и суммы…'),
  mail_translate: tr('Перевожу письмо…'),
  mail_advice: tr('Думаю, что с письмом делать…'),
  file: tr('Открываю вложение…'),
  file_look: tr('Читаю текст с картинки…'),
  file_text: tr('Читаю вложение…'),
  search_documents: tr('Ищу в документах…'),
  document_text: tr('Читаю документ…'),
}
export const stageText = (s: Stage) => (s.n && s.of ? tr('Разбираю письма: {{n}} из {{total}}…', { n: s.n, total: s.of }) : s.stage === 'read' ? (READING[s.tool ?? ''] ?? tr('Читаю данные…')) : s.stage === 'write' ? tr('Пишу ответ…') : tr('Разбираю вопрос…'))

export const ERRORS: Record<ErrorCode, string> = {
  offline: tr('Помощник сейчас недоступен: компьютер с моделью не отвечает. Остальной CONMAX работает как обычно.'),
  busy: tr('Google сейчас не отвечает или перегружен. Попробуйте ещё раз через минуту.'),
  quota: tr('Лимит запросов к Google на сегодня закончился. Он обновляется около полудня по Тбилиси.'),
  key: tr('Google не принял ключ помощника. Сообщите администратору CONMAX.'),
  failed: tr('Не удалось получить ответ. Попробуйте ещё раз.'),
  timeout: tr('Ответ готовился слишком долго. Попробуйте ещё раз или спросите короче.'),
  limit: tr('Слишком много вопросов подряд. Подождите минуту и спросите снова.'),
  denied: tr('У вас больше нет доступа к помощнику. Его даёт администратор в разделе «Роли и права».'),
  signed_out: tr('Сеанс закончился. Обновите страницу и войдите снова.'),
  mail_none: tr('Почта Outlook не подключена, поэтому писем помощник не видит.'),
  mail_denied: tr('У вас нет права подключать почту.'),
  mail_reconnect: tr('Доступ к почте истёк. Подключите её заново в разделе «Почта».'),
  mail_missing: tr('Письма уже нет в ящике.'),
  mail_failed: tr('Не удалось прочитать почту. Попробуйте ещё раз через минуту.'),
}
