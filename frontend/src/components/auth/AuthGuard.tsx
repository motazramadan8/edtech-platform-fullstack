import { Navigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useMeQuery } from '@/services/authApi'
import { hasSession as signedIn } from '@/lib/authSession'

/**
 * Student/parent area guard. The decision comes from the SERVER (/api/auth/me), never
 * from localStorage flags alone — those are only a hint and can be stale or edited.
 * (Content endpoints also enforce approval server-side; this keeps the UI consistent.)
 */
export function AuthGuard({ children }: { children: React.ReactNode }) {
  const hasSession = signedIn()
  const { data: user, isLoading, isError } = useMeQuery(undefined, { skip: !hasSession })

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
  return <>{children}</>
}
