import { useStaffTheme } from '@/lib/uiVersion'
import { cn } from '@/lib/utils'
import { SURFACE_FLEX } from '@/lib/surface'

/**
 * The root of every redesigned staff screen: turns on the redesign tokens (styles/tokens.css, scoped to
 * .staff-v2 so the current staff screens never see them) in the staff member's light or dark choice.
 *
 * Full height, always: at least the page area, and as tall as its content. It sits in the shell's scrolling
 * <main> (a flex column); `flex: 1 0 auto` fills a short page and never shrinks a tall one to the viewport
 * (a `flex-1` from a screen would, leaving the content to overflow past the painted surface).
 */

export function StaffSurface({ className, children }: { className?: string; children: React.ReactNode }) {
  const { theme } = useStaffTheme()
  return (
    <div data-staff-theme={theme} className={cn('staff-v2 min-h-full bg-ui-page font-ui-body text-ui-ink', className)}
      style={{ flex: SURFACE_FLEX }}>
      {children}
    </div>
  )
}
