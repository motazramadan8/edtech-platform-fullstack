/**
 * The server's "service paused" refusal (backend core.suspension.SuspensionMiddleware): 403
 * `{detail, code: 'service_suspended'}`. Kept free of app imports so services/baseApi.ts and store/suspensionSlice.ts
 * can both use it without an import cycle.
 */
import { createAction } from '@reduxjs/toolkit'

export const SERVICE_SUSPENDED_CODE = 'service_suspended'

/** Any API call was refused because the service is paused: show the paused page (store/suspensionSlice.ts). */
export const serviceSuspended = createAction('suspension/serviceSuspended')

export function isServiceSuspendedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { status, data } = error as { status?: unknown; data?: unknown }
  return status === 403 && !!data && typeof data === 'object' && (data as { code?: unknown }).code === SERVICE_SUSPENDED_CODE
}

/** Routes of the student app that stay reachable while paused: the legal pages (/privacy once it exists). */
export const OPEN_PATHS = ['/terms', '/privacy', '/return-policy']

export function isOpenPath(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return OPEN_PATHS.includes(path)
}
