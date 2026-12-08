import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import { IconBox } from './IconBox'
import type { Tone } from './styles'

/**
 * One row type for every list (§2.2): lessons, "next up", results. `done` shows the done style (green check,
 * muted title; no strike-through: it reads as cancelled, owner review of #148) once lesson-done marks exist (data PR D4); until then no caller sets it.
 */
export function ListRow({ icon, tone = 'primary', title, subtitle, trailing, to, done = false, current = false, className }: {
  icon?: ReactNode
  tone?: Tone
  title: ReactNode
  subtitle?: ReactNode
  trailing?: ReactNode
  to?: string
  done?: boolean
  current?: boolean
  className?: string
}) {
  const body = (
    <>
      {icon && <IconBox tone={done ? 'good' : tone}>{icon}</IconBox>}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn('truncate text-[15px] font-semibold text-ui-ink', done && 'text-ui-ink-muted')}>{title}</span>
        {subtitle && <span className="truncate text-[13px] text-ui-ink-muted">{subtitle}</span>}
      </span>
      {trailing}
      {to && !trailing && <ChevronLeft aria-hidden="true" className="h-[18px] w-[18px] flex-none text-ui-ink-muted ltr:rotate-180" />}
    </>
  )
  const cls = cn(
    'flex items-center gap-3.5 rounded-[20px] bg-ui-card shadow-ui-card p-3.5',
    current && 'bg-ui-tint-primary',
    to && 'transition-shadow hover:shadow-ui focus-visible:outline-2 focus-visible:outline-ui-primary-ink',
    className,
  )
  return to
    ? <Link to={to} className={cls} aria-current={current ? 'page' : undefined}>{body}</Link>
    : <div className={cls}>{body}</div>
}
