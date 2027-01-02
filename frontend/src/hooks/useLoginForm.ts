import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAppDispatch } from '@/store/hooks'
import { setCredentials, setUser } from '@/features/auth/authSlice'
import { useLoginMutation, useLazyMeQuery } from '@/services/authApi'
import type { UserRole } from '@/types/index'
import type { ApiValidationError } from '@/types/api'
import { baseApi } from '@/services/baseApi'
import i18n from '@/i18n'
import { normalizePhone } from '@/lib/registerValidation'
import { retryAfterOf, useLoginLock } from '@/lib/loginLock'
import { storeRefresh } from '@/lib/authSession'
import { forgetSignedOut, signedOutNotice } from '@/lib/device'

const DEVICE_REFUSALS: Record<string, string> = {
  device_limit: 'auth.device.limit',
  device_limit_exam: 'auth.device.limitExam',
}

export function useLoginForm() {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const [userType, setUserType] = useState<UserRole>('student')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [fieldError, setFieldError] = useState('')

  const [login, { isLoading }] = useLoginMutation()
  const normalizedPhone = normalizePhone(phone) || phone
  const { seconds: lockedFor, lock } = useLoginLock(normalizedPhone)
  const [fetchMe] = useLazyMeQuery()
  const [signedOut, setSignedOut] = useState(signedOutNotice)
  useEffect(forgetSignedOut, [])   // shown once

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (lockedFor > 0) return
    setFieldError('')
    setSignedOut(null)
    try {
      const tokens = await login({ phone_number: normalizedPhone, password }).unwrap()

      // Drop anything cached for a previous session before loading the new user's data.
      dispatch(baseApi.util.resetApiState())

      // Persist the refresh token (or only the cookie-mode marker, SEC-6); keep access in memory only
      storeRefresh(tokens)
      dispatch(setCredentials({ token: tokens.access }))

      // Fetch user profile to get is_approved + student_type
      const user = await fetchMe().unwrap()
      dispatch(setUser(user))
      localStorage.setItem('userType', user.user_type)
      localStorage.setItem('sessionUserId', String(user.id))

      if (user.user_type === 'PARENT') {
        localStorage.removeItem('pendingApproval')
        navigate('/parent-dashboard')
      } else if (user.user_type === 'STUDENT' && user.is_approved === false) {
        localStorage.setItem('pendingApproval', 'true')
        navigate('/pending-approval')
      } else if (user.must_change_password) {
        // staff reset the password: choose a new one first (AuthGuard keeps every other page closed until then)
        localStorage.removeItem('pendingApproval')
        navigate('/account')
      } else {
        localStorage.removeItem('pendingApproval')
        navigate('/dashboard')
      }
    } catch (err: unknown) {
      const retryAfter = retryAfterOf(err)
      if (retryAfter !== null) {
        lock(retryAfter, normalizedPhone) // the form shows a live countdown instead of a fixed message
        return
      }
      const data = (err as { data?: ApiValidationError & { detail?: string; code?: string } })?.data
      const refusal = DEVICE_REFUSALS[data?.code ?? '']
      setFieldError(refusal ? i18n.t(refusal) : data?.detail ?? i18n.t('auth.invalidCredentials'))
    }
  }

  return {
    userType,
    setUserType,
    phone,
    setPhone,
    password,
    setPassword,
    isLoading,
    fieldError,
    lockedFor,
    signedOut,
    handleSubmit,
  }
}
