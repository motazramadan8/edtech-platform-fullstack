import { afterEach, describe, expect, it } from 'vitest'
import {
  hasSession, inCookieMode, MARKER_KEY, REFRESH_KEY, rememberServerAuthMode, storedRefresh, storeRefresh, wantsCookie,
} from './authSession'

afterEach(() => {
  localStorage.clear()
  rememberServerAuthMode(false)
})

describe('authSession (SEC-6)', () => {
  it('today: a body token is stored as before and counts as a session', () => {
    storeRefresh({ refresh: 'r1' })
    expect(localStorage.getItem(REFRESH_KEY)).toBe('r1')
    expect(localStorage.getItem(MARKER_KEY)).toBeNull()
    expect(hasSession()).toBe(true)
    expect(inCookieMode()).toBe(false)
  })

  it('cookie mode: no token is kept, only the marker; old stored tokens (refresh and access) are dropped', () => {
    localStorage.setItem(REFRESH_KEY, 'old')
    localStorage.setItem('dashboard_access', 'old-access')
    storeRefresh({ refresh_in_cookie: true })
    expect(storedRefresh()).toBeNull()
    expect(localStorage.getItem(MARKER_KEY)).toBe('cookie')
    expect(localStorage.getItem('dashboard_access')).toBeNull()
    expect(hasSession()).toBe(true)
  })

  it('a later body token (switch turned off) replaces the marker', () => {
    storeRefresh({ refresh_in_cookie: true })
    storeRefresh({ refresh: 'r2' })
    expect(inCookieMode()).toBe(false)
    expect(storedRefresh()).toBe('r2')
  })

  it('an answer with neither changes nothing; nothing stored = no session', () => {
    storeRefresh(undefined)
    storeRefresh({})
    expect(hasSession()).toBe(false)
  })

  it('credentials go only to /api/auth/*, only when the server or this browser uses the cookie', () => {
    expect(wantsCookie('auth/login/')).toBe(false)          // today's servers: nothing changes
    rememberServerAuthMode(true)
    expect(wantsCookie('auth/login/')).toBe(true)
    expect(wantsCookie('dashboard/courses/')).toBe(false)
    rememberServerAuthMode(false)
    storeRefresh({ refresh_in_cookie: true })
    expect(wantsCookie('auth/token/refresh/')).toBe(true)
  })
})
