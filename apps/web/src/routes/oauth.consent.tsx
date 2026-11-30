import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useState } from 'react'
import { AuthLayout } from '@/components/app-shell/auth-layout'
import { Button } from '@/components/ui/button'
import { approveAssistant, assistantInfoQuery } from '@/features/assistant/api'
import { assistantRedirect, clearAssistantRequest, readAssistantRequest } from '@/features/assistant/request'
import { tr } from '@/lib/tr'

/** Согласие на подключение ИИ-помощника. Сюда приводит Claude; ответ возвращаем только на адрес, разрешённый в базе. */
export const Route = createFileRoute('/oauth/consent')({
  beforeLoad: ({ context }) => {
    // запрос сохранён в этой вкладке — после входа /login вернёт сюда
    if (context.auth.status === 'signed_out' || context.auth.status === 'mfa_required') throw redirect({ to: '/login' })
    if (context.auth.status === 'no_tenant') throw redirect({ to: '/onboarding' })
  },
  component: ConsentPage,
})

function ConsentPage() {
  const { auth } = Route.useRouteContext()
  const [request] = useState(readAssistantRequest)
  const info = useQuery(assistantInfoQuery(request))
  const [leaving, setLeaving] = useState(false)
  // внутри чужой страницы кнопку «Разрешить» можно подставить под чужой щелчок
  const framed = window.top !== window.self

  const leave = (url: string) => {
    setLeaving(true)
    clearAssistantRequest()
    window.location.replace(url)
  }
  const approve = useMutation({
    mutationFn: approveAssistant,
    onSuccess: (code, req) => leave(assistantRedirect(req, { code })),
  })

  if (!request || framed || info.isError) {
    return (
      <AuthLayout
        title={tr('Не удалось подключить помощника')}
        description={tr('Запрос неправильный или устарел. Вернитесь в Claude и начните подключение заново. Если ошибка повторится, обратитесь к администратору.')}
      >
        {!framed && <HomeButton />}
      </AuthLayout>
    )
  }
  if (info.isPending) {
    return (
      <AuthLayout title={tr('Подключение помощника')}>
        <p role="status" className="text-sm text-muted-foreground">{tr('Проверяем запрос…')}</p>
      </AuthLayout>
    )
  }

  const name = info.data.client_name
  if (!info.data.allowed) {
    return (
      <AuthLayout
        title={tr('Нет права подключать {{name}}', { name })}
        description={tr('Администратор может выдать право «Подключать ИИ-помощника (Claude)» в разделе «Роли и права». Внешним пользователям оно недоступно.')}
      >
        <HomeButton />
      </AuthLayout>
    )
  }

  const host = new URL(request.redirectUri).hostname
  const local = host === 'localhost' || host === '127.0.0.1'
  return (
    <AuthLayout
      title={tr('Подключить {{name}}?', { name })}
      description={tr('Разрешайте, только если вы сами сейчас подключаете {{name}}. Если ссылку вам прислали — нажмите «Отмена».', { name })}
    >
      <div className="flex flex-col gap-4 text-sm">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-md border p-3">
          <dt className="text-muted-foreground">{tr('Ваш аккаунт')}</dt>
          <dd className="break-all font-medium">{auth.session?.user.email}</dd>
          <dt className="text-muted-foreground">{tr('Доступ получит')}</dt>
          <dd className="break-all font-medium">{local ? tr('{{name}} на этом компьютере', { name }) : `${name} (${host})`}</dd>
        </dl>
        <div>
          <p className="font-medium">{tr('{{name}} сможет читать то, что доступно вам:', { name })}</p>
          <ul className="mt-1 list-disc pl-5">
            <li>{tr('ваши задачи и задачи на этажах')}</li>
            <li>{tr('бюджет, если он вам открыт')}</li>
            <li>{tr('текст документов')}</li>
            <li>{tr('номера, мебель и работы')}</li>
          </ul>
        </div>
        <p>{tr('Изменить что-либо в CONMAX он не сможет. Почта, чаты и заметки о сотрудниках ему недоступны.')}</p>
        <p className="rounded-md border bg-muted/50 p-3">
          {tr('Данные из ответов попадут в сервис ИИ и в историю вашего чата. Запросы записываются в журнал CONMAX. Отключить помощника можно в профиле.')}
        </p>
        {approve.isError && (
          <p role="alert" className="text-destructive">{tr('Не удалось разрешить доступ. Попробуйте ещё раз.')}</p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="button" className="sm:flex-1" disabled={approve.isPending || leaving} onClick={() => approve.mutate(request)}>
            {approve.isPending || leaving ? tr('Подключаем…') : tr('Разрешить')}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="sm:flex-1"
            disabled={approve.isPending || leaving}
            onClick={() => leave(assistantRedirect(request, { error: 'access_denied' }))}
          >
            {tr('Отмена')}
          </Button>
        </div>
      </div>
    </AuthLayout>
  )
}

function HomeButton() {
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => {
        clearAssistantRequest()
        window.location.assign('/')
      }}
    >
      {tr('Открыть CONMAX')}
    </Button>
  )
}
