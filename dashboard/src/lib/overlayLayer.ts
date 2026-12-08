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

/**
 * A class a screen gives to the overlays it opens, so its own scoped re-skin still applies once they are drawn in
 * the layer (the v2 studio's `.studio-v2-legacy` around the reused QuestionEditor dialog). null: none.
 */
const OverlayClassContext = createContext<string | null>(null);

export const OverlayClassProvider = OverlayClassContext.Provider;

export function useOverlayClass(): string | null {
  return useContext(OverlayClassContext);
}

/**
 * Sent on `window` (detail: the layer element) when the v2 shell and its overlay layer go away (sign-out, the
 * shell switching to v1). The confirmation prompt, whose provider lives above the shell, answers a request still
 * open in that layer with "no" instead of waiting forever in a detached element.
 */
export const LAYER_GONE_EVENT = "staff-overlay-layer-gone";
