/**
 * After a staff password reset the server flags the account (`must_change_password`, on the login and /me
 * responses): sign-in lands on /account, every guarded page sends the user back there, and a successful change
 * reloads /me so the guard lets them go. Fixture data only.
 */
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  me: undefined as unknown,
  navigate: vi.fn(),
  dispatch: vi.fn(),
  login: vi.fn(),
  fetchMe: vi.fn(),
  changePassword: vi.fn(),
}))

vi.mock('@/services/authApi', async (orig) => ({
  ...(await orig<typeof import('@/services/authApi')>()),
  useMeQuery: () => ({ data: h.me, isLoading: false, isError: false }),
  useLoginMutation: () => [h.login, { isLoading: false }],
  useLazyMeQuery: () => [h.fetchMe],
  useChangePasswordMutation: () => [h.changePassword, { isLoading: false }],
}))
vi.mock('@/store/hooks', () => ({ useAppDispatch: () => h.dispatch }))
vi.mock('react-router-dom', async (orig) => ({
  ...(await orig<typeof import('react-router-dom')>()),
  useNavigate: () => h.navigate,
}))

import { AuthGuard } from './AuthGuard'
import { useLoginForm } from '@/hooks/useLoginForm'
import { useChangePasswordForm } from '@/hooks/useChangePasswordForm'
import { authApi } from '@/services/authApi'

const student = (over: Record<string, unknown> = {}) => ({
  id: 7, phone_number: '01000000007', user_type: 'STUDENT', student_type: 'SCHOOL', is_active: true,
  date_joined: '2026-01-01T00:00:00Z', is_approved: true, must_change_password: false, ...over,
})

function at(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/dashboard" element={<AuthGuard><p>dashboard page</p></AuthGuard>} />
        <Route path="/courses/:id/lectures/:lecture" element={<AuthGuard><p>lecture page</p></AuthGuard>} />
        <Route path="/account" element={<AuthGuard><p>account page</p></AuthGuard>} />
        <Route path="/pending-approval" element={<p>pending page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('refreshToken', 'fixture-refresh')
  vi.clearAllMocks()
})
afterEach(cleanup)

describe('AuthGuard with must_change_password', () => {
  it('sends every guarded page to /account while flagged', () => {
    h.me = student({ must_change_password: true })
    at('/dashboard')
    expect(screen.getByText('account page')).toBeInTheDocument()
    cleanup()
    at('/courses/1/lectures/2')
    expect(screen.getByText('account page')).toBeInTheDocument()
  })

  it('opens /account itself, and every page once the flag is cleared', () => {
    h.me = student({ must_change_password: true })
    at('/account')
    expect(screen.getByText('account page')).toBeInTheDocument()
    cleanup()
    h.me = student()
    at('/dashboard')
    expect(screen.getByText('dashboard page')).toBeInTheDocument()
  })

  it('approval still comes first', () => {
    h.me = student({ is_approved: false, must_change_password: true })
    at('/dashboard')
    expect(screen.getByText('pending page')).toBeInTheDocument()
  })
})

describe('sign-in with must_change_password', () => {
  async function signIn(me: unknown) {
    h.login.mockReturnValue({ unwrap: async () => ({ access: 'fixture-access', refresh: 'fixture-refresh', must_change_password: true }) })
    h.fetchMe.mockReturnValue({ unwrap: async () => me })
    const { result } = renderHook(() => useLoginForm())
    await act(async () => { await result.current.handleSubmit({ preventDefault() {} } as React.FormEvent) })
  }

  it('lands on the account page when flagged, else on the dashboard', async () => {
    await signIn(student({ must_change_password: true }))
    expect(h.navigate).toHaveBeenLastCalledWith('/account')
    await signIn(student())
    expect(h.navigate).toHaveBeenLastCalledWith('/dashboard')
  })
})

describe('changing the password clears the flag', () => {
  it('reloads /me after a successful change (with the fresh token first)', async () => {
    h.changePassword.mockReturnValue({ unwrap: async () => ({ detail: 'ok', access: 'fixture-new-access', refresh: 'fixture-new-refresh' }) })
    const { result } = renderHook(() => useChangePasswordForm('01000000007'))
    act(() => { result.current.setCurrent('Fixture-Temp-1'); result.current.setNext('Fixture-New-Pass-2'); result.current.setConfirm('Fixture-New-Pass-2') })
    await act(async () => { await result.current.submit({ preventDefault() {} } as React.FormEvent) })
    const types = h.dispatch.mock.calls.map(([a]) => (a as { type: string }).type)
    const invalidate = authApi.util.invalidateTags(['Me'])
    expect(types).toContain(invalidate.type)
    expect(types.indexOf(invalidate.type)).toBeGreaterThan(types.findIndex((x) => x.includes('setCredentials')))
    expect(h.dispatch).toHaveBeenCalledWith(invalidate)
    expect(localStorage.getItem('refreshToken')).toBe('fixture-new-refresh')
  })
})
