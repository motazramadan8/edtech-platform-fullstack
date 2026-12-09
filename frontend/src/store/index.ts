import { configureStore } from '@reduxjs/toolkit'
import { baseApi } from '@/services/baseApi'
import authReducer from '@/features/auth/authSlice'
import suspensionReducer from './suspensionSlice'

export const store = configureStore({
  reducer: {
    [baseApi.reducerPath]: baseApi.reducer,
    auth: authReducer,
    suspension: suspensionReducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware().concat(baseApi.middleware),
})

export type RootState = ReturnType<typeof store.getState>
export type AppDispatch = typeof store.dispatch
