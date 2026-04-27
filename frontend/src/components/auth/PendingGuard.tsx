import { Navigate } from 'react-router-dom'

export function PendingGuard({ children }: { children: React.ReactNode }) {
  if (localStorage.getItem('pendingApproval') === 'true') {
    return <Navigate to="/pending-approval" replace />
  }
  return <>{children}</>
}
