import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useFlag, type FlagName } from "@/lib/flags";

/** Renders the route only while `flag` is on; otherwise back to the overview (the dashboard's unknown-route rule). */
export function FlagRoute({ flag, children }: { flag: FlagName; children: ReactNode }) {
  return useFlag(flag) ? <>{children}</> : <Navigate to="/" replace />;
}
