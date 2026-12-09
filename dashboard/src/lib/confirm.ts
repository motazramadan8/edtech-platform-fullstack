import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react";
import { useOverlayLayer } from "@/lib/overlayLayer";
import { useReadOnly } from "@/lib/suspension";
import { t } from "@/i18n";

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
  /** false for a prompt that changes nothing on the server; every prompt today confirms a write (default true) */
  write?: boolean;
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
  // service paused (ReadOnlyScope, read here because the provider sits outside the shells): a write prompt shows
  // the pause reason and only a close button, so neither its confirm button nor Enter can send the write
  const readOnly = useReadOnly();
  // read again when the prompt is answered: one opened before the pause began cannot confirm a write after it
  const pausedNow = useRef(readOnly);
  useEffect(() => { pausedNow.current = readOnly; }, [readOnly]);
  return useCallback(async (options: ConfirmOptions) => {
    const write = options.write !== false;
    const paused = readOnly && write && !options.blockedReason;
    const o = paused ? { ...options, blockedReason: t("suspension.writeDisabled") } : options;
    const ok = await confirm(layer ? { ...o, layer } : o);
    return ok && !(write && pausedNow.current);
  }, [confirm, layer, readOnly]);
}
