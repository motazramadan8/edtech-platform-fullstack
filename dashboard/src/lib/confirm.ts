import { createContext, useContext, type ReactNode } from "react";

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
}

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

export const ConfirmContext = createContext<ConfirmFn>(() => Promise.resolve(false));

/** In-app replacement for window.confirm(): `if (!(await confirm({...}))) return;` */
export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext);
}
