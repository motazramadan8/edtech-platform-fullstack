import { useStaffTheme } from '@/lib/uiVersion'
import { cn } from '@/lib/utils'

/**
 * The root of every redesigned staff screen: turns on the redesign tokens (styles/tokens.css, scoped to
 * .staff-v2 so the current staff screens never see them) in the staff member's light or dark choice.
 */
export function StaffSurface({ className, children }: { className?: string; children: React.ReactNode }) {
  const { theme } = useStaffTheme()
  return (
    <div data-staff-theme={theme} className={cn('staff-v2 min-h-full bg-ui-page font-ui-body text-ui-ink', className)}>
      {children}
    </div>
  )
}
