import { Navigate } from 'react-router-dom'
import { hasSession as signedIn } from '@/lib/authSession'

export function ParentGuard({ children }: { children: React.ReactNode }) {
  const hasSession = signedIn()
  const userType = localStorage.getItem('userType')

  if (!hasSession) return <Navigate to="/login" replace />
  if (userType && userType !== 'PARENT') return <Navigate to="/dashboard" replace />

  return <>{children}</>
}
