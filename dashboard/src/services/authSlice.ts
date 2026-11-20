import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { AuthState, User } from "@/types";

const initialState: AuthState = {
  user: null,
  accessToken: localStorage.getItem("dashboard_access"),
  refreshToken: localStorage.getItem("dashboard_refresh"),
};

const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    setCredentials(state, action: PayloadAction<{ access: string; refresh: string; user?: User }>) {
      state.accessToken = action.payload.access;
      state.refreshToken = action.payload.refresh;
      if (action.payload.user) state.user = action.payload.user;
      localStorage.setItem("dashboard_access", action.payload.access);
      localStorage.setItem("dashboard_refresh", action.payload.refresh);
    },
    setTokens(state, action: PayloadAction<{ access: string; refresh?: string }>) {
      state.accessToken = action.payload.access;
      localStorage.setItem("dashboard_access", action.payload.access);
      // The API rotates refresh tokens and blacklists the old one — always keep the newest.
      if (action.payload.refresh) {
        state.refreshToken = action.payload.refresh;
        localStorage.setItem("dashboard_refresh", action.payload.refresh);
      }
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
    },
  },
});

export const { setCredentials, setTokens, setUser, logout } = authSlice.actions;
export default authSlice.reducer;
