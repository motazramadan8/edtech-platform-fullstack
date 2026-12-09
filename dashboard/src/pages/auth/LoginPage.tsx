import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Eye, EyeOff, Shield } from "lucide-react";
import { useStaffLoginMutation } from "@/services/authApi";
import { setCredentials, setUser } from "@/services/authSlice";
import { useAppDispatch } from "@/store/hooks";
import { BRAND } from "@client/brand";
import { baseApi } from "@/services/baseApi";
import { LanguageToggle } from "@/components/LanguageToggle";
import { isNoRoleError, LOGIN_NOTICE_KEY, NO_ROLE_NOTICE } from "@/lib/access";
import { t } from "@/i18n";
import { normalizePhone } from "@/lib/staffValidation";
import { formatCountdown, retryAfterOf, useLoginLock } from "@/lib/loginLock";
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

export function LoginPage() {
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
        setError(staffRes.status === 403 ? NO_ROLE_NOTICE : "Couldn't load your account. Please try again.");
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

  return (
    <div
      className="min-h-screen flex"
      style={{ background: "linear-gradient(135deg, #070D1A 0%, #0C1628 50%, #0A1530 100%)" }}
    >
      {/* Left panel — branding */}
      <div
        className="hidden lg:flex lg:w-1/2 flex-col items-center justify-center relative overflow-hidden"
        style={{ background: "linear-gradient(160deg, #0D1F3C 0%, #0A1428 60%, #070D1A 100%)" }}
      >
        {/* Grid overlay */}
        <div
          className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage: "linear-gradient(#3A8DE8 1px,transparent 1px), linear-gradient(90deg, #3A8DE8 1px, transparent 1px)",
            backgroundSize: "40px 40px",
          }}
        />

        {/* Glow orb */}
        <div
          className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 rounded-full opacity-20"
          style={{ background: "radial-gradient(circle, #1D5CA8 0%, transparent 70%)" }}
        />

        <div className="relative z-10 text-center px-12">
          {/* Captain logo placeholder */}
          <div className="w-24 h-24 mx-auto mb-8 rounded-2xl flex items-center justify-center relative"
            style={{
              background: "linear-gradient(135deg, #1D5CA8 0%, #0D3A78 100%)",
              boxShadow: "0 0 40px rgba(29, 92, 168, 0.5), inset 0 1px 0 rgba(255,255,255,0.1)"
            }}
          >
            <Shield className="w-12 h-12 text-white" />
            {/* Gold accent corner */}
            <div className="absolute -top-1 -end-1 w-4 h-4 rounded-full" style={{ background: "#C9A227" }} />
          </div>

          <h1
            className="text-4xl font-black tracking-tight mb-2"
            style={{ color: "#E8EEF8", fontFamily: "'Alexandria', sans-serif", letterSpacing: "-0.02em" }}
          >
            {BRAND.name.primary.toUpperCase()}<br />
            <span style={{ color: "#C9A227" }}>{BRAND.name.accent.toUpperCase()}</span>
          </h1>
          <div className="w-16 h-0.5 mx-auto my-4" style={{ background: "linear-gradient(90deg, #C9A227, transparent)" }} />
          <p className="text-sm" style={{ color: "#7A90B5" }}>
            {t("login.internalManagementPlatform")}
          </p>

          {/* Feature list */}
          <div className="mt-12 space-y-3 text-start">
            {[
              "Full course & content management",
              "Student approval workflow",
              "Real-time behavior analytics",
              "Staff access control",
            ].map((f) => (
              <div key={f} className="flex items-center gap-3">
                <div className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: "#C9A227" }} />
                <span className="text-sm" style={{ color: "#7A90B5" }}>{f}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom gold line */}
        <div className="absolute bottom-0 start-0 end-0 h-px" style={{ background: "linear-gradient(90deg, transparent, #C9A227, transparent)" }} />
      </div>

      {/* Right panel — login form */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 relative">
        {/* Mobile logo */}
        <div className="lg:hidden text-center mb-8">
          <div className="w-14 h-14 mx-auto mb-3 rounded-xl flex items-center justify-center"
            style={{ background: "linear-gradient(135deg, #1D5CA8, #0D3A78)", boxShadow: "0 0 24px rgba(29,92,168,0.4)" }}
          >
            <Shield className="w-7 h-7 text-white" />
          </div>
          <p className="text-xs font-semibold tracking-widest uppercase" style={{ color: "#C9A227" }}>{BRAND.name.primary} {BRAND.name.accent}</p>
        </div>

        <div className="w-full max-w-sm">
          <div className="flex justify-end mb-4"><LanguageToggle /></div>
          <div className="mb-8">
            <h2 className="text-2xl font-bold mb-1" style={{ color: "#E8EEF8", fontFamily: "'Alexandria', sans-serif" }}>
              {t("login.staffSignIn")}
            </h2>
            <p className="text-sm" style={{ color: "#7A90B5" }}>
              {t("login.authorizedPersonnelOnly")}
            </p>
          </div>

          <form onSubmit={handleSubmit}>
            <div
              className="rounded-2xl p-6 space-y-5"
              style={{
                background: "#0C1628",
                border: "1px solid #1C2E4A",
                boxShadow: "0 8px 40px rgba(0,0,0,0.4)"
              }}
            >
              {/* Phone input */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-widest" style={{ color: "#7A90B5" }}>
                  {t("login.phoneNumber")}
                </label>
                <input
                  type="tel"
                  placeholder={t("login.n01xxxxxxxxx")}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                  autoFocus
                  className="w-full rounded-lg px-4 py-3 text-sm transition-all duration-200 focus:outline-none"
                  style={{
                    background: "#111F38",
                    border: "1px solid #2A4570",
                    color: "#E8EEF8",
                    fontFamily: "'Alexandria', sans-serif",
                  }}
                  onFocus={(e) => {
                    e.target.style.borderColor = "#2270CC";
                    e.target.style.boxShadow = "0 0 0 3px rgba(29,92,168,0.2)";
                  }}
                  onBlur={(e) => {
                    e.target.style.borderColor = "#2A4570";
                    e.target.style.boxShadow = "none";
                  }}
                />
              </div>

              {/* Password input */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-widest" style={{ color: "#7A90B5" }}>
                  {t("login.password")}
                </label>
                <div className="relative">
                  <input
                    type={showPass ? "text" : "password"}
                    placeholder="••••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="w-full rounded-lg px-4 py-3 pe-11 text-sm transition-all duration-200 focus:outline-none"
                    style={{
                      background: "#111F38",
                      border: "1px solid #2A4570",
                      color: "#E8EEF8",
                      fontFamily: "'Alexandria', sans-serif",
                    }}
                    onFocus={(e) => {
                      e.target.style.borderColor = "#2270CC";
                      e.target.style.boxShadow = "0 0 0 3px rgba(29,92,168,0.2)";
                    }}
                    onBlur={(e) => {
                      e.target.style.borderColor = "#2A4570";
                      e.target.style.boxShadow = "none";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    className="absolute end-3 top-1/2 -translate-y-1/2 transition-colors"
                    style={{ color: "#445A7A" }}
                    onMouseEnter={(e) => (e.currentTarget.style.color = "#7A90B5")}
                    onMouseLeave={(e) => (e.currentTarget.style.color = "#445A7A")}
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Lockout: live countdown until the server accepts attempts again */}
              {lockedFor > 0 && (
                <div role="timer" aria-live="polite"
                  className="rounded-lg px-4 py-3 text-sm"
                  style={{ background: "rgba(245,158,11,0.1)", border: "1px solid rgba(245,158,11,0.3)", color: "#FCD34D" }}
                >
                  <div className="font-bold mb-1">{t("login.lockedTitle")}</div>
                  <div>
                    {t("login.lockedTryAgainIn")}{" "}
                    <span className="font-bold tabular-nums" dir="ltr" style={{ fontSize: 16 }}>{formatCountdown(lockedFor)}</span>
                  </div>
                </div>
              )}

              {/* Error */}
              {error && lockedFor === 0 && (
                <div
                  className="rounded-lg px-4 py-3 text-sm flex items-center gap-2"
                  style={{ background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.25)", color: "#FCA5A5" }}
                >
                  <span className="text-red-400">⚠</span>
                  {error}
                </div>
              )}

              {/* Submit */}
              <button
                type="submit"
                disabled={isLoading || lockedFor > 0}
                className="w-full py-3 rounded-lg font-bold text-sm transition-all duration-200 disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                style={{
                  background: "linear-gradient(135deg, #1D5CA8 0%, #2270CC 100%)",
                  color: "white",
                  fontFamily: "'Alexandria', sans-serif",
                  boxShadow: "0 4px 20px rgba(29,92,168,0.4)",
                }}
                onMouseEnter={(e) => !isLoading && ((e.currentTarget.style.boxShadow = "0 6px 28px rgba(29,92,168,0.55)"), (e.currentTarget.style.transform = "translateY(-1px)"))}
                onMouseLeave={(e) => ((e.currentTarget.style.boxShadow = "0 4px 20px rgba(29,92,168,0.4)"), (e.currentTarget.style.transform = "none"))}
              >
                {isLoading ? (
                  <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                  </svg>
                ) : null}
                {isLoading ? t("login.signingIn") : t("login.signIn")}
              </button>
            </div>
          </form>

          <p className="text-center text-xs mt-6" style={{ color: "#2A4570" }}>
            {t("login.unauthorizedAccessIsProhibitedAnd")}
          </p>
        </div>

        {/* Version tag */}
        <div className="absolute bottom-6 text-xs" style={{ color: "#1C2E4A" }}>
          {BRAND.name.primary} {BRAND.name.accent} {t("login.admin")}
        </div>
      </div>
    </div>
  );
}
