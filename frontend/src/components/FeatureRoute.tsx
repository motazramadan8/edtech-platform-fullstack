import type { ReactNode } from 'react'
import { useFeatureState, type FeatureKey } from '@/lib/features'
import PageNotFound from '@/pages/layout/PageNotFound'

/** Renders the route only while `feature` is on for this client; otherwise the normal 404 page. */
export function FeatureRoute({ feature, children }: { feature: FeatureKey; children: ReactNode }) {
  const state = useFeatureState(feature)
  if (state === 'loading') return null
  return state === 'on' ? <>{children}</> : <PageNotFound />
}
