import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useLazyMeQuery } from '@/services/authApi'
import { useAppDispatch, useAppSelector } from '@/store/hooks'
import { clearCredentials, selectCurrentToken, setUser } from '@/features/auth/authSlice'
import { logout as endSession } from '@/lib/session'
import { hasSession, MARKER_KEY } from '@/lib/authSession'

/** The pending-approval screen's two actions (log out, check the status); shared by its current and v2 screens. */
export function usePendingApproval() {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const token = useAppSelector(selectCurrentToken)
  const [fetchMe, { isFetching: checking }] = useLazyMeQuery()
  const [status, setStatus] = useState<string | null>(null)

  async function handleLogout() {
    dispatch(clearCredentials())
    await endSession(token) // revokes the token, clears the session and reloads into /login
  }

  async function handleCheckStatus() {
    setStatus(null)
    // Not logged in (e.g. right after registering): log in to check.
    if (!hasSession()) {
      localStorage.removeItem('pendingApproval')
      navigate('/login')
      return
    }
    try {
      // Always ask the server — never trust a cached answer for this.
      const user = await fetchMe(undefined, false).unwrap()
      dispatch(setUser(user))
      if (user.user_type !== 'STUDENT' || user.is_approved === true) {
        localStorage.removeItem('pendingApproval')
        navigate(user.user_type === 'PARENT' ? '/parent-dashboard' : '/dashboard', { replace: true })
      } else {
        setStatus(t('pending.notYet'))
      }
    } catch {
      // Session expired / account deactivated → log in again to see the real status.
      localStorage.removeItem('refreshToken')
      localStorage.removeItem(MARKER_KEY)
      localStorage.removeItem('pendingApproval')
      dispatch(clearCredentials())
      navigate('/login')
    }
  }

  return { checking, status, handleLogout, handleCheckStatus }
}
