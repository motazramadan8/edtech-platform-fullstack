import { createContext, useCallback, useContext, type ReactNode } from "react";
import { useOverlayLayer } from "@/lib/overlayLayer";

export interface ConfirmOptions {
  title: string;
  /** body text / content */
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  /** loads extra content (e.g. "used in these courses") while the dialog is open */
  details?: () => Promise<ReactNode>;
  /** when set, the action is not possible: only a close button is shown */
  blockedReason?: ReactNode;
  /** set by useConfirm inside the v2 shell: the prompt is drawn in its overlay layer (components/OverlayLayer.tsx) */
  layer?: HTMLElement | null;
}

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

export const ConfirmContext = createContext<ConfirmFn>(() => Promise.resolve(false));

/** In-app replacement for window.confirm(): `if (!(await confirm({...}))) return;` */
export function useConfirm(): ConfirmFn {
  const confirm = useContext(ConfirmContext);
  // the provider sits above the router, outside the v2 shell: the caller's overlay layer (if any) goes with the
  // request, so the prompt is drawn in the caller's theme and layer order; none (staff_ui_v2 off): unchanged
  const layer = useOverlayLayer();
  return useCallback((options: ConfirmOptions) => confirm(layer ? { ...options, layer } : options), [confirm, layer]);
}
