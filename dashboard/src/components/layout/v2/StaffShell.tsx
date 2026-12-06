import { Outlet } from "react-router-dom";
import { useStaffTheme } from "@/lib/uiVersion";
import { StaffSideNav } from "./StaffSideNav";

/**
 * The redesigned staff shell (docs/design/redesign.md §3.2, plan PR 15): the v2 side nav and the page. AppLayout
 * draws it for staff_ui_v2 = 'v2' only, after the same account checks as the current shell.
 *
 * Only the nav carries the redesign tokens (`.staff-v2` in the staff member's light or dark choice). The page area
 * keeps the current dashboard's background, so a screen not yet redesigned looks exactly as it does today, and a
 * redesigned screen paints its own surface over it (StaffSurface).
 */
export function StaffShell() {
  const { theme } = useStaffTheme();
  return (
    <div className="flex h-screen overflow-hidden" data-staff-shell="v2" style={{ background: "var(--navy-950)" }}>
      <div className="staff-v2 h-full font-ui-body" data-staff-theme={theme}>
        <StaffSideNav />
      </div>
      <main className="flex min-w-0 flex-1 flex-col overflow-auto">
        <Outlet />
      </main>
    </div>
  );
}
