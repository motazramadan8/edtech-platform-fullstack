import type { ReactNode } from "react";
import { useFeature, type FeatureKey } from "@/lib/features";

/** Renders `children` (a menu item, a button, a section) only while `feature` is on; otherwise `fallback`. */
export function FeatureGate({ feature, children, fallback = null }: { feature: FeatureKey; children: ReactNode; fallback?: ReactNode }) {
  return useFeature(feature) ? <>{children}</> : <>{fallback}</>;
}
