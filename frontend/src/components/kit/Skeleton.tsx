import { cn } from '@/lib/utils'

/** Loading placeholder with the shape of the real content, so the layout does not jump. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-2xl bg-ui-line', className)} />
}
