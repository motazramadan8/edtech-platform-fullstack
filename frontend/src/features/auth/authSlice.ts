import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { CurrentUser } from '@/types/api'
import type { RootState } from '@/store'

interface AuthState {
  token: string | null
  user: CurrentUser | null
}

const initialState: AuthState = {
  token: null,
  user: null,
}

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setCredentials(state, action: PayloadAction<{ token: string; user?: CurrentUser }>) {
      state.token = action.payload.token
      if (action.payload.user) state.user = action.payload.user
    },
    setUser(state, action: PayloadAction<CurrentUser>) {
      state.user = action.payload
    },
    clearCredentials(state) {
      state.token = null
      state.user = null
    },
  },
})

export const { setCredentials, setUser, clearCredentials } = authSlice.actions
export default authSlice.reducer

export const selectCurrentToken = (state: RootState) => state.auth.token
export const selectCurrentUser = (state: RootState) => state.auth.user
export const selectIsApproved = (state: RootState) => state.auth.user?.is_approved ?? null
