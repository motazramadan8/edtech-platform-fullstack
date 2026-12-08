import { useStaffUiVersion } from '@/lib/uiVersion'
import { SURFACE_FLEX } from '@/lib/surface'

/**
 * A staff screen that has no redesigned version yet, drawn inside the v2 shell (staff_ui_v2 on). The v2 shell paints
 * the redesign page colour (StaffShell); these screens were built for the dark navy page only, so they keep it here,
 * full height, as one block instead of a mix. With staff_ui_v2 off this renders its children unchanged (no wrapper),
 * so the current shell is untouched.
 */
export function LegacySurface({ children }: { children: React.ReactNode }) {
  const version = useStaffUiVersion()
  if (version !== 'v2') return <>{children}</>
  return (
    <div data-legacy-surface className="flex min-h-full flex-col"
      style={{ flex: SURFACE_FLEX, background: 'var(--navy-950)', color: 'var(--text-100)' }}>
      {children}
    </div>
  )
}
