import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { TONE, type Tone } from './styles'

export function Chip({ tone = 'primary', className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12.5px] font-semibold', TONE[tone], className)}>
      {children}
    </span>
  )
}
