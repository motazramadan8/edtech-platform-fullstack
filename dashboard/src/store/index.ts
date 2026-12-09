import { configureStore, createListenerMiddleware, isRejectedWithValue } from "@reduxjs/toolkit";
import { baseApi } from "@/services/baseApi";
import { featuresStateApi } from "@/services/featuresStateApi";
import authReducer from "@/services/authSlice";
import suspensionReducer, { suspendedWriteRefused } from "./suspensionSlice";
import { isSuspendedError } from "@/lib/access";

/**
 * Service paused: a WRITE (an RTK mutation) the server refused with 403 `service_suspended` highlights the banner and
 * re-reads features-state, so the banner shows even before the next minute's poll.
 * - Mutations only: staff reads are never refused while paused, and a refused query must never trigger another query
 *   (features-state itself refused would otherwise re-read itself in a loop).
 * - The forced re-read happens at most once every REFETCH_GAP_MS, however many writes are refused.
 */
export const REFETCH_GAP_MS = 10_000;
let lastForcedRead = Number.NEGATIVE_INFINITY;
/** Tests only: forget when the last forced re-read happened. */
export function resetSuspensionListener() {
  lastForcedRead = Number.NEGATIVE_INFINITY;
}

const suspension = createListenerMiddleware();
suspension.startListening({
  matcher: isRejectedWithValue,
  effect: (action, api) => {
    const arg = (action.meta as { arg?: { type?: string; endpointName?: string } }).arg;
    if (arg?.type !== "mutation" || arg.endpointName === "featuresState") return;
    if (!isSuspendedError(action.payload)) return;
    api.dispatch(suspendedWriteRefused());
    const now = Date.now();
    if (now - lastForcedRead < REFETCH_GAP_MS) return;
    lastForcedRead = now;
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
