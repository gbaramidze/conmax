import { tr } from '@/lib/tr'
import { cn } from '@/lib/utils'
import { useSidebarHidden } from '@/components/app-shell/sidebar-state'

/**
 * Каркас страницы, пока она грузится: серые блоки повторяют раскладку будущего экрана,
 * чтобы было видно «идёт загрузка», а не «ничего не происходит».
 * Показывается роутером (pendingComponent) после короткой задержки — быстрые переходы его не видят.
 */
export type SkeletonVariant = 'list' | 'cards' | 'detail' | 'board' | 'dashboard' | 'calendar' | 'viewer' | 'project'

export function PageSkeleton({ variant = 'list', label }: { variant?: SkeletonVariant; label?: string }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className="flex flex-col gap-5">
      <span className="sr-only">{label ?? tr('Загружаем…')}</span>
      {variant === 'project' ? <ProjectBody /> : (
        <>
          <Header />
          {variant === 'list' && <ListBody />}
          {variant === 'cards' && <CardsBody />}
          {variant === 'detail' && <DetailBody />}
          {variant === 'board' && <BoardBody />}
          {variant === 'dashboard' && <DashboardBody />}
          {variant === 'calendar' && <CalendarBody />}
          {variant === 'viewer' && <Bone className="h-[60vh] w-full rounded-lg" />}
        </>
      )}
    </div>
  )
}

/** Один серый блок; пульсирует только если человек не просил убрать анимацию. */
export function Bone({ className }: { className?: string }) {
  return <div aria-hidden className={cn('rounded-md bg-foreground/[0.07] motion-safe:animate-pulse', className)} />
}

function Header() {
  return (
    <div className="flex flex-col gap-2">
      <Bone className="h-7 w-44 sm:w-56" />
      <Bone className="h-4 w-64 max-w-full sm:w-80" />
    </div>
  )
}

function Toolbar() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Bone className="h-9 w-full sm:w-64" />
      <Bone className="h-9 w-24" />
      <Bone className="h-9 w-24" />
      <Bone className="h-9 w-20" />
    </div>
  )
}

const ROW_WIDTHS = ['w-3/5', 'w-2/5', 'w-1/2', 'w-2/3', 'w-1/3', 'w-3/5', 'w-1/2', 'w-2/5']

function ListBody() {
  return (
    <>
      <Toolbar />
      <div className="overflow-hidden rounded-lg border bg-card shadow-soft">
        {ROW_WIDTHS.map((w, i) => (
          <div key={i} className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0">
            <Bone className="size-8 shrink-0 rounded-full" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Bone className={cn('h-4', w)} />
              <Bone className="h-3 w-1/4" />
            </div>
            <Bone className="hidden h-6 w-20 shrink-0 rounded-full sm:block" />
          </div>
        ))}
      </div>
    </>
  )
}

function CardsBody() {
  return (
    <>
      <Toolbar />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-soft">
            <Bone className="h-24 w-full" />
            <Bone className="h-4 w-2/3" />
            <Bone className="h-3 w-1/3" />
          </div>
        ))}
      </div>
    </>
  )
}

function DetailBody() {
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4 rounded-lg border bg-card p-5 shadow-soft">
        <Bone className="h-4 w-full" />
        <Bone className="h-4 w-11/12" />
        <Bone className="h-4 w-4/5" />
        <Bone className="h-4 w-2/3" />
        <Bone className="mt-3 h-32 w-full" />
      </div>
      <div className="flex flex-col gap-3 rounded-lg border bg-card p-5 shadow-soft">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex flex-col gap-1.5">
            <Bone className="h-3 w-1/3" />
            <Bone className="h-4 w-2/3" />
          </div>
        ))}
      </div>
    </div>
  )
}

function BoardBody() {
  return (
    <div className="flex gap-3 overflow-hidden">
      {[4, 3, 5, 2].map((n, c) => (
        <div key={c} className="flex w-72 shrink-0 flex-col gap-2 rounded-lg bg-muted/50 p-2">
          <Bone className="h-5 w-32" />
          {Array.from({ length: n }, (_, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-md border bg-card p-3">
              <Bone className="h-4 w-4/5" />
              <Bone className="h-3 w-1/2" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function DashboardBody() {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-lg border bg-card p-4 shadow-soft">
            <Bone className="h-3 w-2/3" />
            <Bone className="h-7 w-1/2" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-5 shadow-soft">
          <Bone className="h-4 w-40" />
          <Bone className="h-48 w-full" />
        </div>
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-5 shadow-soft">
          <Bone className="h-4 w-32" />
          {ROW_WIDTHS.slice(0, 5).map((w, i) => <Bone key={i} className={cn('h-4', w)} />)}
        </div>
      </div>
    </>
  )
}

function CalendarBody() {
  return (
    <>
      <div className="flex items-center gap-2">
        <Bone className="h-9 w-9" />
        <Bone className="h-9 w-40" />
        <Bone className="h-9 w-9" />
      </div>
      <div className="grid grid-cols-7 gap-1 rounded-lg border bg-card p-2 shadow-soft">
        {Array.from({ length: 35 }, (_, i) => <Bone key={i} className="h-16 sm:h-24" />)}
      </div>
    </>
  )
}

/** Вход в проект: шапка проекта, затем обзор. */
function ProjectBody() {
  return (
    <>
      <div className="overflow-hidden rounded-lg border bg-card shadow-soft">
        <Bone className="h-14 w-full rounded-none" />
        <div className="flex flex-col gap-2 p-4">
          <Bone className="h-6 w-56 max-w-full" />
          <Bone className="h-4 w-72 max-w-full" />
        </div>
      </div>
      <DashboardBody />
    </>
  )
}

/**
 * Каркас всего приложения — пока читается вход и профиль (первая загрузка, обновление страницы F5):
 * боковая панель и верхняя полоса на месте, внутри — каркас страницы. Раньше здесь был пустой экран.
 */
export function AppShellSkeleton() {
  const rail = useSidebarHidden()
  return (
    <div className={cn('min-h-svh', rail ? 'lg:pl-16' : 'lg:pl-[17rem]')}>
      <div aria-hidden className={cn('fixed inset-y-0 left-0 hidden border-r border-sidebar-border bg-sidebar lg:block', rail ? 'w-16' : 'w-[17rem]')} />
      <div aria-hidden className="h-14 border-b bg-card shadow-soft max-lg:bg-background/95" />
      <main className="mx-auto w-full max-w-[80rem] px-4 pb-24 pt-5 sm:px-6 lg:px-8 lg:pb-10 lg:pt-6">
        <PageSkeleton />
      </main>
      <div aria-hidden className="fixed inset-x-0 bottom-0 h-16 border-t bg-card lg:hidden" />
    </div>
  )
}
