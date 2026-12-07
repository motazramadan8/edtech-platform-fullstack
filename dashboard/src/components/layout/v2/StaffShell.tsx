import { Outlet } from "react-router-dom";
import { useStaffTheme } from "@/lib/uiVersion";
import { StaffSideNav } from "./StaffSideNav";

/**
 * The redesigned staff shell (docs/design/redesign.md §3.2, plan PR 15): the v2 side nav and the page. AppLayout
 * draws it for staff_ui_v2 = 'v2' only, after the same account checks as the current shell.
 *
 * The whole shell is one `.staff-v2` scope in the staff member's light or dark choice, and paints the redesign page
 * colour, so the nav, the page and the space below a short page are always one theme. A redesigned screen paints its
 * own surface (StaffSurface, full height); a screen not yet redesigned keeps its dark page inside LegacySurface.
 */
export function StaffShell() {
  const { theme } = useStaffTheme();
  return (
    <div className="staff-v2 flex h-screen overflow-hidden bg-ui-page" data-staff-shell="v2" data-staff-theme={theme}>
      <div className="h-full font-ui-body">
        <StaffSideNav />
      </div>
      <main className="flex min-w-0 flex-1 flex-col overflow-auto">
        <Outlet />
      </main>
    </div>
  );
}
