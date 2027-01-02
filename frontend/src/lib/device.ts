/**
 * This browser as a "device" of the student's account (signed feature `device_limit`, docs/DEVICE_LIMIT.md). The id is a
 * random value made only once the server has the feature on; signing out keeps it. No imports from the app: authSession,
 * baseApi and the paused page use it.
 */
import { deviceClass } from './deviceClass'

const ID_KEY = 'deviceId'
const NOTICE_KEY = 'deviceNotice'

export type SignedOutReason = 'replaced' | 'removed'
export interface DeviceFields { device_id?: string; device_kind?: string }

function stored(): string | null {
  try { return localStorage.getItem(ID_KEY) } catch { return null }
}

/** What a sign-in or a token refresh says about this browser: nothing until it has an id. */
export function deviceFields(): DeviceFields {
  const id = stored()
  return id ? { device_id: id, device_kind: deviceClass(navigator.userAgent, navigator.maxTouchPoints) } : {}
}

export function ensureDeviceId() {
  if (stored()) return
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  try { localStorage.setItem(ID_KEY, Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')) } catch { /* storage unavailable: an unknown device */ }
}

/** The server signed this device out: why, or null when the refusal is about something else. */
export function signedOutReason(error: { status?: unknown; data?: unknown } | undefined): SignedOutReason | null {
  const data = error?.data as { code?: unknown; reason?: unknown } | undefined
  if (error?.status !== 401 || data?.code !== 'device_signed_out') return null
  return data.reason === 'replaced' ? 'replaced' : 'removed'
}

/** Kept for the sign-in page, which the app opens with a full reload. */
export function rememberSignedOut(reason: SignedOutReason) {
  try { localStorage.setItem(NOTICE_KEY, reason) } catch { /* the page opens without the text */ }
}
export function signedOutNotice(): SignedOutReason | null {
  try {
    const reason = localStorage.getItem(NOTICE_KEY)
    return reason === 'replaced' || reason === 'removed' ? reason : null
  } catch { return null }
}
export function forgetSignedOut() {
  try { localStorage.removeItem(NOTICE_KEY) } catch { /* nothing was kept */ }
}
