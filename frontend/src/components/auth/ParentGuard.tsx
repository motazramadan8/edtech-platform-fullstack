import { Navigate } from 'react-router-dom'

export function ParentGuard({ children }: { children: React.ReactNode }) {
  const hasSession = !!localStorage.getItem('refreshToken')
  const userType = localStorage.getItem('userType')

  if (!hasSession) return <Navigate to="/login" replace />
  if (userType && userType !== 'PARENT') return <Navigate to="/dashboard" replace />

  return <>{children}</>
}
