/**
 * The staff sign-in itself: validation, calls, errors, lockout and the redirect, moved unchanged from LoginPage.tsx so
 * the current page (LoginPage.tsx) and the redesigned one (v2/LoginV2.tsx) share them. Screens only draw.
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useStaffLoginMutation } from "@/services/authApi";
import { setCredentials, setUser } from "@/services/authSlice";
import { useAppDispatch } from "@/store/hooks";
import { baseApi } from "@/services/baseApi";
import { isNoRoleError, LOGIN_NOTICE_KEY, NO_ROLE_NOTICE } from "@/lib/access";
import { t } from "@/i18n";
import { normalizePhone } from "@/lib/staffValidation";
import { retryAfterOf, useLoginLock } from "@/lib/loginLock";
import { COOKIE_INIT } from "@/lib/authSession";

/** Revoke a refresh token we decided not to keep (best effort). */
async function revoke(api: string, refresh: string | undefined) {
  try {
    // SEC-6 cookie mode: no token in the answer; the API revokes the one it just put in the staff cookie
    const cookie = !refresh;
    await fetch(`${api}/api/auth/logout/`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cookie ? COOKIE_INIT.headers : {}) },
      body: JSON.stringify(refresh ? { refresh } : {}),
      ...(cookie ? { credentials: COOKIE_INIT.credentials } : {}),
    });
  } catch { /* ignore */ }
}

/** `accountNotLoaded`: the message when the password was right but the staff profile did not load. */
export function useStaffLogin({ accountNotLoaded }: { accountNotLoaded: string }) {
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  // A notice left by a forced sign-out (e.g. the account's role was removed) — shown once.
  // (Read in the initializer — which StrictMode may run twice — and cleared in an effect.)
  const [error, setError] = useState(() => {
    try { return sessionStorage.getItem(LOGIN_NOTICE_KEY) ?? ""; } catch { return ""; }
  });
  useEffect(() => {
    try { sessionStorage.removeItem(LOGIN_NOTICE_KEY); } catch { /* storage unavailable */ }
  }, []);
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [login, { isLoading }] = useStaffLoginMutation();
  const normalizedPhone = normalizePhone(phone) || phone;
  const { seconds: lockedFor, lock } = useLoginLock(normalizedPhone);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (lockedFor > 0) return;
    setError("");
    try {
      const result = await login({ phone_number: normalizedPhone, password }).unwrap();
      dispatch(baseApi.util.resetApiState()); // nothing cached from a previous session survives

      const api = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";
      const auth = { Authorization: `Bearer ${result.access}` };
      const meRes = await fetch(`${api}/api/auth/me/`, { headers: auth });
      const me = meRes.ok ? await meRes.json() : null;
      if (!me?.is_staff && !me?.is_superuser) {
        await revoke(api, result.refresh);
        setError(t("login.accessDeniedStaffAccountsOnly"));
        return;
      }
      // Staff need a role to use the dashboard (the server refuses role-less staff at login too).
      const staffRes = await fetch(`${api}/api/dashboard/staff/me/`, { headers: auth });
      if (!staffRes.ok) {
        await revoke(api, result.refresh);
        setError(staffRes.status === 403 ? NO_ROLE_NOTICE : accountNotLoaded);
        return;
      }
      dispatch(setCredentials({ access: result.access, refresh: result.refresh, refresh_in_cookie: result.refresh_in_cookie }));
      dispatch(setUser(me));
      navigate("/");
    } catch (err) {
      const e = err as { status?: number | string; data?: { detail?: string; code?: string } };
      if (isNoRoleError(e)) setError(NO_ROLE_NOTICE);
      else if (e?.status === 403 && e.data?.detail) setError(e.data.detail);
      else if (e?.status === 429) lock(retryAfterOf(e) ?? 60, normalizedPhone); // live countdown below
      else setError(t("login.invalidCredentialsPleaseTryAgain"));
    }
  }

  return { phone, setPhone, password, setPassword, showPass, setShowPass, error, lockedFor, isLoading, handleSubmit };
}
