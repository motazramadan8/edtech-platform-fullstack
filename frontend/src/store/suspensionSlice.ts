/**
 * "Service paused" (backend core.suspension): whether the student app shows the paused page.
 *
 * - `suspended` turns on when /api/status/ answers `{suspended: true}`, or when ANY API call is refused with
 *   403 `{code: 'service_suspended'}` (services/baseApi.ts dispatches `serviceSuspended`).
 * - It never turns off in place: the app's data was refused while paused, so a fresh start is the only clean way
 *   back. Each NEW status answer `false` while the page shows bumps `resumeSignals`; the gate then reloads the page
 *   (components/SuspensionGate.tsx, at most once a minute).
 * - Not part of the API cache: switching the language (which resets that cache) keeps the page.
 */
import { createSlice } from '@reduxjs/toolkit'
import { statusApi } from '@/services/statusApi'
import { serviceSuspended } from '@/lib/suspension'

interface SuspensionState {
  suspended: boolean
  resumeSignals: number
}

const initialState: SuspensionState = { suspended: false, resumeSignals: 0 }

const suspensionSlice = createSlice({
  name: 'suspension',
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder.addCase(serviceSuspended, (state) => {
      state.suspended = true
    })
    builder.addMatcher(statusApi.endpoints.serviceStatus.matchFulfilled, (state, { payload }) => {
      if (payload?.suspended === true) state.suspended = true
      else if (payload?.suspended === false && state.suspended) state.resumeSignals += 1
    })
  },
})

export { serviceSuspended }
export default suspensionSlice.reducer
