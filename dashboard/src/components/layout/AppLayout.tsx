import { useEffect } from "react";
import { PageOutlet } from "./PageOutlet";
import { Sidebar } from "./Sidebar";
import { StaffShell } from "./v2/StaffShell";
import { lastVersion, useStaffTheme, useStaffUiVersion } from "@/lib/uiVersion";
import { useGetStaffMeQuery } from "@/services/authApi";
import { useAppSelector } from "@/store/hooks";
import { endSession } from "@/lib/session";
import { isNoRoleError, LOGIN_NOTICE_KEY, NO_ROLE_NOTICE } from "@/lib/access";
import { t } from "@/i18n";
import { ReadOnlyScope, SuspendedBanner } from "@/components/SuspendedBanner";

export function AppLayout() {
  const refreshToken = useAppSelector((s) => s.auth.refreshToken);
  // Re-checked on every load and when the tab regains focus, so removing someone's last role
  // takes effect without waiting for them to log out.
  const { data: me, error, refetch } = useGetStaffMeQuery(undefined, { refetchOnFocus: true });
  const noRole = isNoRoleError(error);
  const version = useStaffUiVersion();
  const { theme } = useStaffTheme();

  useEffect(() => {
    if (!noRole) return;
    try { sessionStorage.setItem(LOGIN_NOTICE_KEY, NO_ROLE_NOTICE); } catch { /* storage unavailable */ }
    // endSession clears the stored tokens and does a full reload into /login (which shows the notice).
    // Don't dispatch logout() first: AuthGuard would client-navigate to /login and consume the notice early.
    void endSession(refreshToken);
  }, [noRole, refreshToken]);

  // the shell follows staff_ui_v2 (chosen once, above the shell): until the config answers, the loading state
  // below, never the current shell first and then the new one (docs/design/redesign.md §6.2)
  if (!me || version === "loading") {
    const body = error && !noRole ? (
      <div style={{ textAlign: "center" }}>
        <p>{t("appLayout.couldnTLoadYourAccount")}</p>
        <button className="btn-secondary" style={{ marginTop: 12 }} onClick={() => refetch()}>{t("appLayout.retry")}</button>
      </div>
    ) : "Loading…";
    // on the redesign (now, or last time on this browser) the loading line uses its page colour in the staff
    // member's theme, so a load never flashes dark in light mode; otherwise exactly the current loading line
    if (version === "v2" || (version === "loading" && lastVersion() === "v2")) {
      return (
        <div className="staff-v2 flex h-screen items-center justify-center bg-ui-page text-ui-ink-muted" data-staff-theme={theme}
          data-loading-surface="v2" style={{ fontSize: 13 }}>
          {body}
        </div>
      );
    }
    return (
      <div className="flex h-screen items-center justify-center" style={{ background: "#060C18", color: "#4A6480", fontSize: 13 }}>
        {body}
      </div>
    );
  }

  if (version === "v2") return <StaffShell />;

  return (
    <ReadOnlyScope>
    <div className="flex h-screen overflow-hidden" style={{ background: "#060C18" }}>
      <Sidebar />
      {/* flex-1 + overflow-auto: normal pages scroll freely; editor uses h-full internally */}
      <main className="flex-1 flex flex-col overflow-auto" style={{ marginInlineStart: 220 }}>
        <SuspendedBanner look="v1" />
        <PageOutlet />
      </main>
    </div>
    </ReadOnlyScope>
  );
}
