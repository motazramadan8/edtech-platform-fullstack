/**
 * Class recipes of the redesign kit (docs/design/redesign.md §2.2), for elements that are not kit components
 * themselves (a router <Link> styled as a button, for example). Tokens only: never a colour literal.
 */
import { cn } from '@/lib/utils'

export type ButtonVariant = 'primary' | 'accent' | 'quiet' | 'outline'
export type Tone = 'primary' | 'accent' | 'good' | 'warn' | 'bad' | 'neutral'

const BUTTON: Record<ButtonVariant, string> = {
  primary: 'bg-ui-primary text-ui-on-primary hover:opacity-90',
  accent: 'bg-ui-accent text-ui-on-accent hover:opacity-90',
  quiet: 'bg-transparent text-ui-ink-soft hover:bg-ui-tint-primary hover:text-ui-primary-ink',
  outline: 'bg-ui-card text-ui-ink border border-ui-line-strong hover:border-ui-primary-ink',
}

/** min-h-11: 44 px touch target (§2.2). */
export function buttonClass(variant: ButtonVariant = 'primary', className?: string): string {
  return cn(
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl px-5 py-2.5 text-[15px] font-semibold',
    'transition-[opacity,background-color,color,border-color] duration-150 cursor-pointer',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary-ink',
    'disabled:cursor-not-allowed disabled:opacity-50',
    BUTTON[variant],
    className,
  )
}

export const iconButtonClass = (className?: string) =>
  cn(
    'inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-ui-card text-ui-ink-soft cursor-pointer',
    'hover:text-ui-primary-ink hover:bg-ui-tint-primary transition-colors',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary-ink',
    className,
  )

/** Soft background + readable text for a tone (chips, icon boxes, score pills). */
export const TONE: Record<Tone, string> = {
  primary: 'bg-ui-tint-primary text-ui-primary-ink',
  accent: 'bg-ui-tint-accent text-ui-accent-ink',
  good: 'bg-ui-good-bg text-ui-good',
  warn: 'bg-ui-warn-bg text-ui-warn',
  bad: 'bg-ui-bad-bg text-ui-bad',
  neutral: 'bg-ui-sunken text-ui-ink-soft',
}
