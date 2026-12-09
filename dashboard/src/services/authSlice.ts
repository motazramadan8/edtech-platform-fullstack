import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { AuthState, User } from "@/types";
import { ACCESS_KEY, inCookieMode, MARKER_KEY, storedRefresh, storeRefresh } from "@/lib/authSession";

// SEC-6 cookie mode: no token is stored at all; AuthGuard restores the access token from the httpOnly cookie.
const initialState: AuthState = {
  user: null,
  accessToken: inCookieMode() ? null : localStorage.getItem(ACCESS_KEY),
  refreshToken: storedRefresh(),
};

type Tokens = { access: string; refresh?: string; refresh_in_cookie?: boolean };

function keep(state: AuthState, payload: Tokens) {
  state.accessToken = payload.access;
  storeRefresh(payload);
  if (payload.refresh_in_cookie) {
    state.refreshToken = null;
    return;
  }
  localStorage.setItem(ACCESS_KEY, payload.access);
  // The API rotates refresh tokens and blacklists the old one — always keep the newest.
  if (payload.refresh) state.refreshToken = payload.refresh;
}

const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    setCredentials(state, action: PayloadAction<Tokens & { user?: User }>) {
      keep(state, action.payload);
      if (action.payload.user) state.user = action.payload.user;
    },
    setTokens(state, action: PayloadAction<Tokens>) {
      keep(state, action.payload);
    },
    setUser(state, action: PayloadAction<User>) {
      state.user = action.payload;
    },
    logout(state) {
      state.user = null;
      state.accessToken = null;
      state.refreshToken = null;
      localStorage.removeItem("dashboard_access");
      localStorage.removeItem("dashboard_refresh");
      localStorage.removeItem(MARKER_KEY);
    },
  },
});

export const { setCredentials, setTokens, setUser, logout } = authSlice.actions;
export default authSlice.reducer;
