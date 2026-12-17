import { useEffect, useState } from "react";
import { useMatch } from "react-router-dom";
import { PageOutlet } from "@/components/layout/PageOutlet";
import { useStaffTheme } from "@/lib/uiVersion";
import { OverlayLayerHost } from "@/components/OverlayLayer";
import { LAYER_GONE_EVENT, OverlayLayerProvider } from "@/lib/overlayLayer";
import { StaffSideNav } from "./StaffSideNav";
import { ReadOnlyScope, SuspendedBanner } from "@/components/SuspendedBanner";

/**
 * The redesigned staff shell (docs/design/redesign.md §3.2, plan PR 15): the v2 side nav and the page. AppLayout
 * draws it for staff_ui_v2 = 'v2' only, after the same account checks as the current shell.
 *
 * The whole shell is one `.staff-v2` scope in the staff member's light or dark choice, and paints the redesign page
 * colour, so the nav, the page and the space below a short page are always one theme. A redesigned screen paints its
 * own surface (StaffSurface, full height); a screen not yet redesigned keeps its dark page inside LegacySurface.
 *
 * Dialogs, drawers and the confirmation prompt are drawn in the overlay layer at the end of the scope
 * (components/OverlayLayer.tsx): same theme as the page, above the sticky header and table rows (lib/layers.ts).
 */
export function StaffShell() {
  const { theme } = useStaffTheme();
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  // the layer goes away with the shell: a confirmation still open in it is answered "no" (lib/overlayLayer.ts)
  useEffect(() => () => { if (layer) window.dispatchEvent(new CustomEvent(LAYER_GONE_EVENT, { detail: layer })); }, [layer]);
  // the lecture studio is a full-screen editor (design fix plan PR 15): no side nav; its header leads back
  const fullScreen = !!useMatch("/studio/lectures/:lectureId");
  return (
    <ReadOnlyScope>
    <div className="staff-v2 flex h-screen overflow-hidden bg-ui-page" data-staff-shell="v2" data-staff-theme={theme}
      data-full-screen={fullScreen || undefined}>
      <OverlayLayerProvider value={layer}>
        {!fullScreen && (
          <div className="h-full font-ui-body">
            <StaffSideNav />
          </div>
        )}
        <main className="flex min-w-0 flex-1 flex-col overflow-auto">
          <SuspendedBanner look="v2" />
          <PageOutlet />
        </main>
      </OverlayLayerProvider>
      <OverlayLayerHost hostRef={setLayer} />
    </div>
    </ReadOnlyScope>
  );
}
