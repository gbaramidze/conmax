import { tr } from '@/lib/tr'
import { LocationTreeSelect } from '@/features/locations/location-tree-select'

/** Выбор локации деревом проекта (этаж › помещение, любой уровень). `value`/`onChange` — id или null. */
export function LocationSelect({
  projectId,
  value,
  onChange,
  disabled,
  className,
  noneLabel = tr('Без локации'),
  ariaLabel = tr('Локация'),
  size = 'default',
}: {
  size?: 'default' | 'sm'
  projectId: string
  value: string | null
  onChange: (id: string | null) => void
  disabled?: boolean
  className?: string
  noneLabel?: string
  ariaLabel?: string
}) {
  return (
    <LocationTreeSelect
      projectId={projectId}
      value={value}
      onChange={onChange}
      disabled={disabled}
      className={className}
      noneLabel={noneLabel}
      ariaLabel={ariaLabel}
      size={size}
    />
  )
}
