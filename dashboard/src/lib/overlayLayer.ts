import { createContext, useContext } from "react";

/**
 * The v2 staff shell's overlay layer element (components/OverlayLayer.tsx), given to the screens by StaffShell.
 * null: no layer (staff_ui_v2 off, a screen kept in LegacySurface, or not mounted yet): overlays render in place.
 */
const OverlayLayerContext = createContext<HTMLElement | null>(null);

export const OverlayLayerProvider = OverlayLayerContext.Provider;

/** The v2 overlay layer element, or null. */
export function useOverlayLayer(): HTMLElement | null {
  return useContext(OverlayLayerContext);
}
