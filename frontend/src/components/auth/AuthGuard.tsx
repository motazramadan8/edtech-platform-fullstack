import { Navigate, useLocation } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useMeQuery } from '@/services/authApi'
import { hasSession as signedIn } from '@/lib/authSession'

/**
 * Student/parent area guard. The decision comes from the SERVER (/api/auth/me), never
 * from localStorage flags alone — those are only a hint and can be stale or edited.
 * (Content endpoints also enforce approval server-side; this keeps the UI consistent.)
 *
 * After a staff password reset (`must_change_password`) every guarded page sends the user to /account, the
 * change-password screen, until they choose their own password (the change clears the flag on the server).
 */
/** the account page holds the change-password form */
const MUST_CHANGE_PATH = '/account'

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const hasSession = signedIn()
  const { data: user, isLoading, isError } = useMeQuery(undefined, { skip: !hasSession })
  const { pathname } = useLocation()

  if (!hasSession) return <Navigate to="/login" replace />
  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center" aria-busy="true">
        <Loader2 className="h-6 w-6 animate-spin text-astral" />
      </div>
    )
  }
  if (isError || !user) return <Navigate to="/login" replace />

  if (user.user_type === 'STUDENT' && user.is_approved !== true) {
    localStorage.setItem('pendingApproval', 'true')
    return <Navigate to="/pending-approval" replace />
  }
  localStorage.removeItem('pendingApproval')
  if (user.must_change_password && pathname !== MUST_CHANGE_PATH) return <Navigate to={MUST_CHANGE_PATH} replace />
  return <>{children}</>
}
