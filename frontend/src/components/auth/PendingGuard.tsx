import { Navigate } from 'react-router-dom'
import { hasSession as signedIn } from '@/lib/authSession'

export function PendingGuard({ children }: { children: React.ReactNode }) {
  const isPending = localStorage.getItem('pendingApproval') === 'true'
  const hasSession = signedIn()

  if (isPending) return <Navigate to="/pending-approval" replace />
  if (hasSession) return <Navigate to="/dashboard" replace />

  return <>{children}</>
}
