import { Navigate } from 'react-router-dom'
import { useUiVersion } from '@/lib/uiVersion'
import { MyUsagePageV2 } from './v2/MyUsagePageV2'

/** /my-usage (AI Speaking Reviewer). Only the redesigned screens have it: the current ones never show the menu entry. */
export default function MyUsagePage() {
  const version = useUiVersion()
  if (version === 'v2') return <MyUsagePageV2 />
  if (version === 'loading') return null
  return <Navigate to="/dashboard" replace />
}
