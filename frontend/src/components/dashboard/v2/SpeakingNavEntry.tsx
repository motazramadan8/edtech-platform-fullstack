import type { ReactNode } from 'react'
import { useFeature } from '@/lib/features'
import { useGetSpeakingUsageQuery } from '@/services/speakingApi'

/**
 * The "My usage" menu entry of the AI Speaking Reviewer: its child shows only while the feature is on AND the usage
 * endpoint answers (it answers 404 while the teacher hides the page). With the feature off nothing renders and no
 * request is made: the query lives in the inner component, which is never mounted then.
 */
export function SpeakingNavEntry({ children }: { children: ReactNode }) {
  const on = useFeature('ai_speaking')
  return on ? <WhenUsageAnswers>{children}</WhenUsageAnswers> : null
}

function WhenUsageAnswers({ children }: { children: ReactNode }) {
  const { isSuccess } = useGetSpeakingUsageQuery()
  return isSuccess ? <>{children}</> : null
}
