import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { TONE, type Tone } from './styles'

/** The rounded square holding an icon in list rows, stat tiles and empty states. */
export function IconBox({ tone = 'primary', size = 'md', className, children }: {
  tone?: Tone
  size?: 'sm' | 'md' | 'lg'
  className?: string
  children: ReactNode
}) {
  const box = { sm: 'h-10 w-10 rounded-xl', md: 'h-12 w-12 rounded-2xl', lg: 'h-16 w-16 rounded-3xl' }[size]
  return (
    <span aria-hidden="true" className={cn('flex flex-none items-center justify-center', box, TONE[tone], className)}>
      {children}
    </span>
  )
}
