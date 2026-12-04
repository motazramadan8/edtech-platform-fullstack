import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useFeatureState, type FeatureKey } from "@/lib/features";

/** Renders the route only while `feature` is on; otherwise back to the overview (the dashboard's unknown-route rule). */
export function FeatureRoute({ feature, children }: { feature: FeatureKey; children: ReactNode }) {
  const state = useFeatureState(feature);
  if (state === "loading") return null;
  return state === "on" ? <>{children}</> : <Navigate to="/" replace />;
}
