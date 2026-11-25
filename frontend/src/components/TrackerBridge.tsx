import { useEffect } from 'react'
import { useMeQuery } from '@/services/authApi'
import { store } from '@/store'
import { initTracker, stopTracker } from '@/lib/tracker'

/**
 * Starts the behaviour tracker (lib/tracker.ts) while a STUDENT is signed in and stops it on logout.
 * Feeds the staff Behaviour page, the student profile's activity / attendance and watch time.
 * (Course completion does NOT depend on it: lecture opens are recorded by the server.)
 */
export function TrackerBridge() {
  let hasSession = false
  try {
    hasSession = !!localStorage.getItem('refreshToken')
  } catch {
    /* storage blocked */
  }
  const { data: me } = useMeQuery(undefined, { skip: !hasSession })
  const studentId = hasSession && me?.user_type === 'STUDENT' ? me.id : null

  useEffect(() => {
    if (studentId === null) return
    initTracker({
      apiUrl: import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000',
      // Access token lives in memory (Redux); the tracker queues events until it's available.
      getToken: () => store.getState().auth.token,
    })
    return () => stopTracker()
  }, [studentId])

  return null
}
