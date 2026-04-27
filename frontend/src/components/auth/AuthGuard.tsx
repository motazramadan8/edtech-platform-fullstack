import { Navigate } from 'react-router-dom'

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const hasSession = !!localStorage.getItem('refreshToken')
  const isPending = localStorage.getItem('pendingApproval') === 'true'

  if (!hasSession) return <Navigate to="/login" replace />
  if (isPending) return <Navigate to="/pending-approval" replace />

  return <>{children}</>
}
