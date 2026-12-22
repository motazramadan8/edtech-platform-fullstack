/**
 * Features the control plane switches on per client (backend/core/features.py, docs/FEATURE_ENTITLEMENTS.md).
 * The backend is the authority (its endpoints answer 404 while a feature is off); this only hides routes, menu
 * items and components.
 *
 *   const chapters = useFeature("lecture_chapters");
 *   { path: "x", element: <FeatureRoute feature="lecture_chapters">…</FeatureRoute> }
 *   <FeatureGate feature="ai_speaking"><NavLink …/></FeatureGate>
 *
 * Fail closed: every feature is OFF until GET /api/features/ answers, if it fails, and if its answer is not a
 * list. Keys not in the catalog are ignored. A key that is not in the catalog does not type-check.
 */
import { useClientConfigQuery } from "@/services/configApi";
import { useFeaturesQuery } from "@/services/featuresApi";
import { FEATURE_KEYS, type FeatureKey } from "./features.gen";
import { isFlagOn, type FlagName } from "./flags";

export type { FeatureKey };

const KNOWN: ReadonlySet<string> = new Set(FEATURE_KEYS);

export function enabledFeatures(data: unknown): ReadonlySet<FeatureKey> {
  if (!Array.isArray(data)) return new Set();
  return new Set(data.filter((k): k is FeatureKey => typeof k === "string" && KNOWN.has(k)));
}

export type FeatureState = "loading" | "on" | "off";

/** "loading" until the first answer; then "on" only if the server listed the key. An error is "off". */
export function useFeatureState(key: FeatureKey): FeatureState {
  const { data, isLoading } = useFeaturesQuery();
  if (isLoading) return "loading";
  return enabledFeatures(data).has(key) ? "on" : "off";
}

export function useFeature(key: FeatureKey): boolean {
  return useFeatureState(key) === "on";
}

/** For menus: `isOff(key)` is true only once the server answered without `key` (a menu entry never flickers out and
 *  back while the list loads). Entries with no key are core: never off. `isOff(key, true)` (a feature that is off by
 *  default) is also true while the list loads. */
export function useFeatureOff(): (key?: FeatureKey, untilOn?: boolean) => boolean {
  const { data, isLoading } = useFeaturesQuery();
  const on = enabledFeatures(data);
  // untilOn: a feature that is OFF by default (ai_speaking) is hidden until the server lists it, so a client without it never sees its entry
  return (key, untilOn) => !!key && (untilOn || !isLoading) && !on.has(key);
}

/** §2.3 (docs/design/all-modules-behind-flags.md): a module with a server sub-switch flag counts as ON only when its
 *  key AND that flag are on. The same pairs as the backend's core/modules.py READS_SUB_SWITCH. */
const SUB_SWITCH: Partial<Record<FeatureKey, FlagName>> = { student_tracking: "behavior_tracking" };

/** useFeatureState for a module's data shown elsewhere (tabs, sections): "off" also while its sub-switch flag is off. */
export function useModuleState(key: FeatureKey): FeatureState {
  const state = useFeatureState(key);
  const { data } = useClientConfigQuery();
  const flag = SUB_SWITCH[key];
  return state === "on" && flag && !isFlagOn(data?.flags, flag) ? "off" : state;
}

export function useModuleOn(key: FeatureKey): boolean {
  return useModuleState(key) === "on";
}
