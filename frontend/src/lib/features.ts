/**
 * Features the control plane switches on per client (backend/core/features.py, docs/FEATURE_ENTITLEMENTS.md).
 * The backend is the authority (its endpoints answer 404 while a feature is off); this only hides routes, menu
 * items and components.
 *
 *   const chapters = useFeature('lecture_chapters')
 *   <Route path="/x" element={<FeatureRoute feature="lecture_chapters"><X /></FeatureRoute>} />
 *   <FeatureGate feature="ai_speaking"><SpeakingButton /></FeatureGate>
 *
 * Fail closed: every feature is OFF until GET /api/features/ answers, if it fails, and if its answer is not a
 * list. Keys not in the catalog are ignored. A key that is not in the catalog does not type-check.
 */
import { useFeaturesQuery } from '@/services/featuresApi'
import { FEATURE_KEYS, type FeatureKey } from './features.gen'

export type { FeatureKey }

const KNOWN: ReadonlySet<string> = new Set(FEATURE_KEYS)

export function enabledFeatures(data: unknown): ReadonlySet<FeatureKey> {
  if (!Array.isArray(data)) return new Set()
  return new Set(data.filter((k): k is FeatureKey => typeof k === 'string' && KNOWN.has(k)))
}

export type FeatureState = 'loading' | 'on' | 'off'

/** 'loading' until the first answer; then 'on' only if the server listed the key. An error is 'off'. */
export function useFeatureState(key: FeatureKey): FeatureState {
  const { data, isLoading } = useFeaturesQuery()
  if (isLoading) return 'loading'
  return enabledFeatures(data).has(key) ? 'on' : 'off'
}

export function useFeature(key: FeatureKey): boolean {
  return useFeatureState(key) === 'on'
}
