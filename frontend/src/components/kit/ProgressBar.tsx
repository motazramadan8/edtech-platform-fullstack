import { cn } from '@/lib/utils'

/**
 * `label` says WHAT is measured (for example "lessons opened"), never a guess (§5). Non-text parts use the
 * readable ink, so the fill keeps 3:1 against the track even for a light client colour (§1.3).
 */
export function ProgressBar({ value, max = 100, label, tone = 'primary', className }: {
  value: number
  max?: number
  label: string
  tone?: 'primary' | 'accent'
  className?: string
}) {
  const safeMax = max > 0 ? max : 100
  const pct = Math.max(0, Math.min(100, (value / safeMax) * 100))
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={Math.max(0, Math.min(safeMax, value))}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-ui-line', className)}
    >
      <div
        className={cn('h-full rounded-full', tone === 'accent' ? 'bg-ui-accent' : 'bg-ui-primary-ink')}
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}
