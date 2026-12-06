/** Class recipes of the redesigned auth screens (ui_v2). Tokens only. */
import { cn } from '@/lib/utils'

export const inputClassV2 = cn(
  'block h-12 w-full rounded-2xl border border-ui-line-strong bg-ui-sunken px-4 text-[15px] text-ui-ink',
  'placeholder:text-ui-ink-muted outline-none focus-visible:border-ui-primary-ink focus-visible:outline-2',
  'focus-visible:outline-offset-0 focus-visible:outline-ui-primary-ink disabled:cursor-not-allowed disabled:opacity-60',
)
