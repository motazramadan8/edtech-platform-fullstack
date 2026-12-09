import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { COOKIE_INIT, inCookieMode } from "@/lib/authSession";
import { logout, setTokens } from "@/services/authSlice";

const API_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";

/**
 * Signed-in pages only. In SEC-6 cookie mode the access token lives in memory, so after a reload it is gone while the
 * session is not: ask the API for a new one with the httpOnly cookie first, then decide.
 */
export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { accessToken } = useAppSelector((s) => s.auth);
  const dispatch = useAppDispatch();
  const restoring = !accessToken && inCookieMode();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!restoring) return;
    let live = true;
    fetch(`${API_URL}/api/auth/token/refresh/`, {
      method: "POST", body: "{}", credentials: COOKIE_INIT.credentials,
      headers: { "Content-Type": "application/json", ...COOKIE_INIT.headers },
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((data) => { if (live) dispatch(setTokens(data)); })
      .catch(() => { if (live) { dispatch(logout()); setFailed(true); } });
    return () => { live = false; };
  }, [restoring, dispatch]);

  if (accessToken) return <>{children}</>;
  if (restoring && !failed) return null;   // a moment while the session comes back from the cookie
  return <Navigate to="/login" replace />;
}
