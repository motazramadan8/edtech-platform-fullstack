/**
 * The redesigned staff sign-in (staff_ui_v2). Presentation only: every rule, call, message and redirect is the current
 * page's, through the same hook (pages/auth/useStaffLogin.ts). Colours only from the redesign tokens, the mark and the
 * name from the client's brand, in the staff member's light or dark choice.
 */
import { useId } from "react";
import { Eye, EyeOff, Languages, Loader2, Moon, Sun } from "lucide-react";
import { BRAND } from "@client/brand";
import iconmark from "virtual:brand-iconmark";
import { Alert, Btn, Card, Field, Input } from "@/components/kit/ui";
import { FOCUS } from "@/components/kit/styles";
import { StaffSurface } from "@/components/StaffSurface";
import { currentLanguage, switchLanguage, t } from "@/i18n";
import { formatCountdown } from "@/lib/loginLock";
import { useStaffTheme } from "@/lib/uiVersion";
import { cn } from "@/lib/utils";
import { useStaffLogin } from "../useStaffLogin";

// 16px on a phone: iOS zooms into a field with smaller text
const FIELD = "h-12 text-base sm:text-sm";

/** Always on a white tile, in dark too: a dark mark would be lost on the dark card or on the client's own colour. */
function Mark({ className }: { className: string }) {
  return <img src={iconmark} alt="" data-brand-mark className={cn("shrink-0 bg-[var(--ui-neutral-0)] object-contain", className)} />;
}

function Toggles() {
  const { theme, toggleTheme } = useStaffTheme();
  const nextLang = currentLanguage() === "ar" ? "en" : "ar";
  return (
    <div className="flex justify-end gap-2">
      <Btn onClick={switchLanguage} title={t("common.switchLanguage")} aria-label={t("common.switchLanguage")}>
        <Languages size={16} aria-hidden="true" />
        <span lang={nextLang}>{nextLang === "ar" ? "العربية" : "English"}</span>
      </Btn>
      <Btn onClick={toggleTheme} aria-pressed={theme === "dark"} title={t("staffShell.darkMode")} aria-label={t("staffShell.darkMode")}
        className="w-10 px-0">
        {theme === "dark" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
      </Btn>
    </div>
  );
}

export function LoginV2() {
  const { phone, setPhone, password, setPassword, showPass, setShowPass, error, lockedFor, isLoading, handleSubmit } =
    useStaffLogin({ accountNotLoaded: t("login.accountNotLoaded") });
  const passwordId = useId();
  const name = `${BRAND.name.primary} ${BRAND.name.accent}`;

  return (
    <StaffSurface className="flex min-h-screen">
      {/* wide screens: the client's own panel */}
      <aside className="relative hidden w-[44%] flex-col items-center justify-center overflow-hidden bg-ui-primary px-12 text-center text-ui-on-primary lg:flex">
        <span aria-hidden="true" className="absolute -top-40 -end-40 size-[28rem] rounded-full border-[56px] border-ui-on-primary/5" />
        <span aria-hidden="true" className="absolute -bottom-48 -start-32 size-[32rem] rounded-full border-[56px] border-ui-on-primary/5" />
        <Mark className="relative size-28 rounded-3xl p-4" />
        {/* a long name wraps between its two parts, never at a hyphen inside one */}
        <p dir="auto" className="relative m-0 mt-7 font-ui-display text-3xl font-bold leading-tight xl:text-4xl">
          <span className="inline-block">{BRAND.name.primary}</span> <span className="inline-block">{BRAND.name.accent}</span>
        </p>
        <span aria-hidden="true" className="relative my-5 h-1 w-14 rounded-full bg-ui-accent" />
        <p className="relative m-0 text-base">{t("login.internalManagementPlatform")}</p>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col px-4 py-4 sm:px-8 sm:py-6">
        <Toggles />
        <div className="m-auto w-full max-w-md py-8">
          <div className="mb-6 flex flex-col items-center gap-3 text-center lg:hidden">
            <Mark className="size-16 rounded-2xl p-2 shadow-ui-card" />
            <p dir="auto" className="m-0 font-ui-display text-lg font-bold">{name}</p>
          </div>

          <Card className="p-5 shadow-ui sm:p-8">
            <h1 className="m-0 font-ui-display text-2xl font-bold">{t("login.staffSignIn")}</h1>
            <p className="m-0 mt-1 text-sm text-ui-ink-muted">{t("login.authorizedPersonnelOnly")}</p>

            <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-5">
              <Field label={t("login.phoneNumber")}>
                <Input type="tel" dir="ltr" autoComplete="username" required autoFocus value={phone} onChange={(e) => setPhone(e.target.value)}
                  placeholder={t("login.n01xxxxxxxxx")} className={cn(FIELD, "rtl:text-right")} />
              </Field>

              {/* not a <Field>: its label would take the show button's name into the password field's name */}
              <div className="flex flex-col gap-2">
                <label htmlFor={passwordId} className="text-[13px] font-semibold text-ui-ink-soft">{t("login.password")}</label>
                <div className="relative">
                  <Input id={passwordId} type={showPass ? "text" : "password"} autoComplete="current-password" required value={password}
                    onChange={(e) => setPassword(e.target.value)} placeholder="••••••••••" className={cn(FIELD, "pe-12")} />
                  <button type="button" onClick={() => setShowPass(!showPass)}
                    aria-label={showPass ? t("staffV2.hidePassword") : t("staffV2.showPassword")}
                    className={cn("absolute end-1.5 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-ui-ink-soft hover:bg-ui-sunken", FOCUS)}>
                    {showPass ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                  </button>
                </div>
              </div>

              {/* lockout: live countdown until the server accepts attempts again */}
              {lockedFor > 0 && (
                <div className="rounded-xl bg-ui-warn-bg px-4 py-3 text-sm text-ui-warn">
                  <p role="alert" className="m-0 font-bold">{t("login.lockedTitle")}</p>
                  <p role="timer" className="m-0 mt-1">
                    {t("login.lockedTryAgainIn")}{" "}
                    <span dir="ltr" className="text-base font-bold tabular-nums">{formatCountdown(lockedFor)}</span>
                  </p>
                </div>
              )}
              <Alert message={lockedFor === 0 ? error : null} />

              <Btn type="submit" tone="primary" disabled={isLoading || lockedFor > 0} className="h-12 w-full font-semibold">
                {isLoading && <Loader2 size={17} aria-hidden="true" className="animate-spin" />}
                {isLoading ? t("login.signingIn") : t("login.signIn")}
              </Btn>
            </form>
          </Card>

          <p className="m-0 mt-6 text-center text-xs text-ui-ink-muted">{t("login.unauthorizedAccessIsProhibitedAnd")}</p>
        </div>
      </main>
    </StaffSurface>
  );
}
