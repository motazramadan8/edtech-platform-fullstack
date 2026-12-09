import { configureStore, createListenerMiddleware, isRejectedWithValue } from "@reduxjs/toolkit";
import { baseApi } from "@/services/baseApi";
import { featuresStateApi } from "@/services/featuresStateApi";
import authReducer from "@/services/authSlice";
import suspensionReducer, { suspendedWriteRefused } from "./suspensionSlice";
import { isSuspendedError } from "@/lib/access";

/**
 * Service paused: a call the server refused with 403 `service_suspended` (a write: staff may still read) highlights
 * the banner and re-reads features-state at once, so the banner shows even before the next minute's poll.
 */
const suspension = createListenerMiddleware();
suspension.startListening({
  matcher: isRejectedWithValue,
  effect: (action, api) => {
    if (!isSuspendedError(action.payload)) return;
    api.dispatch(suspendedWriteRefused());
    void api.dispatch(featuresStateApi.endpoints.featuresState.initiate(undefined, { forceRefetch: true, subscribe: false }));
  },
});

export const store = configureStore({
  reducer: {
    auth: authReducer,
    suspension: suspensionReducer,
    [baseApi.reducerPath]: baseApi.reducer,
  },
  middleware: (getDefault) => getDefault().prepend(suspension.middleware).concat(baseApi.middleware),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
