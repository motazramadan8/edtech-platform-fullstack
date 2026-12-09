import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { authApi, useChangePasswordMutation } from '@/services/authApi'
import { setCredentials } from '@/features/auth/authSlice'
import { useAppDispatch } from '@/store/hooks'
import { passwordError } from '@/lib/registerValidation'
import { storeRefresh } from '@/lib/authSession'

export type PwErrors = Partial<Record<'current_password' | 'new_password' | 'confirm_password', string>>

/**
 * The account page's change-password form: local checks, the request, the token swap on success and the error
 * mapping. Shared by the current and the redesigned account screens (moved from AccountPage.tsx unchanged).
 */
export function useChangePasswordForm(phone: string) {
  const dispatch = useAppDispatch()
  const [changePassword, { isLoading }] = useChangePasswordMutation()
  const { t } = useTranslation()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<PwErrors>({})
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  function clear(field: keyof PwErrors) {
    setErrors((e) => ({ ...e, [field]: undefined }))
    setMessage(null)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const errs: PwErrors = {}
    if (!current) errs.current_password = t('account.pw.currentRequired')
    const strength = passwordError(next, phone)
    if (strength) errs.new_password = strength
    else if (next === current) errs.new_password = t('account.pw.mustDiffer')
    if (!confirm) errs.confirm_password = t('account.pw.confirmRequired')
    else if (confirm !== next) errs.confirm_password = t('account.pw.mismatch')
    setErrors(errs)
    if (Object.keys(errs).length) return

    try {
      const res = await changePassword({ current_password: current, new_password: next, confirm_password: confirm }).unwrap()
      // Other sessions were signed out; keep this one with the fresh tokens.
      storeRefresh(res)
      dispatch(setCredentials({ token: res.access }))
      // the server cleared must_change_password: reload /me (with the fresh token) so AuthGuard lets the user go
      dispatch(authApi.util.invalidateTags(['Me']))
      setCurrent(''); setNext(''); setConfirm('')
      setMessage({ ok: true, text: res.detail || t('account.pw.changed') })
    } catch (err) {
      const { status, data } = (err as { status?: number | string; data?: Record<string, unknown> }) ?? {}
      if (status === 429) {
        setMessage({ ok: false, text: t('errors.throttled') })
        return
      }
      const first = (v: unknown) => (Array.isArray(v) ? String(v[0]) : typeof v === 'string' ? v : undefined)
      const mapped: PwErrors = {
        current_password: first(data?.current_password),
        new_password: first(data?.new_password),
        confirm_password: first(data?.confirm_password),
      }
      setErrors(mapped)
      setMessage({
        ok: false,
        text: first(data?.detail) ?? (Object.values(mapped).some(Boolean)
          ? t('account.pw.fixFields')
          : t('account.pw.failed')),
      })
    }
  }

  return { current, setCurrent, next, setNext, confirm, setConfirm, errors, message, isLoading, clear, submit }
}
