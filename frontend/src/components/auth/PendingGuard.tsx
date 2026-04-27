import { Navigate } from 'react-router-dom'

export function PendingGuard({ children }: { children: React.ReactNode }) {
  const isPending = localStorage.getItem('pendingApproval') === 'true'
  const hasSession = !!localStorage.getItem('refreshToken')

  if (isPending) return <Navigate to="/pending-approval" replace />
  if (hasSession) return <Navigate to="/dashboard" replace />

  return <>{children}</>
}
