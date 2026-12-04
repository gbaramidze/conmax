// Цвета прогресса — один оттенок (зелёный, как полосы выполнения во всём приложении):
// чем больше сделано, тем темнее. «Не начато» — нейтральный серый, не цвет.
export const GREEN = { done: '#15803d', bar: '#16a34a', progress: '#86efac', wash: 'rgba(22,163,74,0.10)' }

export function heatStyle(v: number): { background?: string; color?: string; className?: string } {
  if (v < 0.5) return { className: 'bg-muted text-muted-foreground' }
  if (v < 25) return { background: '#dcfce7', color: '#14532d' }
  if (v < 50) return { background: '#a7f0bf', color: '#14532d' }
  if (v < 75) return { background: '#5fd68a', color: '#052e16' }
  if (v < 99.5) return { background: '#22a855', color: '#ffffff' }
  return { background: '#15803d', color: '#ffffff' }
}
