import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

export type CardVariant = 'plain' | 'active' | 'hero'

const VARIANT: Record<CardVariant, string> = {
  plain: 'bg-ui-card shadow-ui-card text-ui-ink',
  active: 'bg-ui-card shadow-ui-card text-ui-ink outline-[2.5px] outline -outline-offset-[2.5px] outline-ui-primary',
  hero: 'relative overflow-hidden bg-ui-primary text-ui-on-primary',
}

export function Card({ variant = 'plain', className, ...props }: HTMLAttributes<HTMLDivElement> & { variant?: CardVariant }) {
  return <div className={cn('rounded-3xl', VARIANT[variant], className)} {...props} />
}
