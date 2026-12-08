import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useOverlayClass, useOverlayLayer } from "@/lib/overlayLayer";

/**
 * The overlay layer of the redesigned staff shell (staff_ui_v2): one element at the end of the shell's `.staff-v2`
 * scope (StaffShell) where every dialog, drawer and confirmation is drawn.
 *
 * Why: a dialog drawn where it is opened sits inside that place's stacking context. On /orders the proof viewer
 * opened inside the sticky inspector, so the sticky page header and table header row painted over it. In the
 * layer it stacks only against the other layers (lib/layers.ts). The layer carries `.staff-legacy-bridge`
 * (styles/legacy-bridge.css), so a current dialog reused by a redesigned screen (the course builder's "Add to" and
 * "Edit lecture", the confirmation prompt) reads the redesign tokens in the staff member's light or dark choice
 * instead of its dark navy.
 *
 * The element reaches the screens through lib/overlayLayer.ts. No layer (staff_ui_v2 off, or a screen kept in
 * LegacySurface): overlays render where they stand, exactly as before.
 */

/** Draws its children in the v2 overlay layer when there is one, otherwise in place. A screen's overlay class
 *  (OverlayClassProvider) goes with them, on a `display: contents` box, so its scoped rules still apply. */
export function Overlay({ children }: { children: ReactNode }) {
  const layer = useOverlayLayer();
  const scope = useOverlayClass();
  if (!layer) return <>{children}</>;
  return createPortal(scope ? <div className={`${scope} contents`} data-overlay-scope="">{children}</div> : children, layer);
}

/** The layer element itself (StaffShell): a `display: contents` box, so it never takes part in the shell layout. */
export function OverlayLayerHost({ hostRef }: { hostRef: (el: HTMLDivElement | null) => void }) {
  return <div ref={hostRef} data-overlay-layer="" className="staff-legacy-bridge contents" />;
}
