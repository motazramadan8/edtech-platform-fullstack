/**
 * Feature flags in the staff dashboard. The backend is the source of truth (backend/core/flags.py, enforced with
 * requires_flag); this only hides routes, menus and UI for features that are off on this server.
 *
 *   const tracking = useFlag("behavior_tracking")
 *   { path: "behavior", element: <FlagRoute flag="behavior_tracking">…</FlagRoute> }   (components/FlagRoute)
 *
 * Values come from GET /api/client-config/. Until it answers (or if it fails) the registry defaults apply.
 */
import { useClientConfigQuery } from "@/services/configApi";
import { FLAG_DEFAULTS, type FlagName } from "./flags.gen";

export type { FlagName };

export function isFlagOn(flags: Partial<Record<FlagName, boolean>> | undefined, name: FlagName): boolean {
  const value = flags?.[name];
  return typeof value === "boolean" ? value : FLAG_DEFAULTS[name];
}

export function useFlag(name: FlagName): boolean {
  const { data } = useClientConfigQuery();
  return isFlagOn(data?.flags, name);
}
