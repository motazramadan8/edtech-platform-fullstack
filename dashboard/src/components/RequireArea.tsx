import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Lock } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { usePermissions } from "@/lib/permissions";
import type { Area } from "@/lib/access";
import { t } from "@/i18n";
import { roleLabel } from "@/lib/roles";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { StaffSurface } from "@/components/StaffSurface";
import { Card, StaffTopBar } from "@/components/kit/ui";
import { btnClass } from "@/components/kit/styles";

/** Route guard: renders the page only when the user's roles grant access to `area`. */
export function RequireArea({ area, children }: { area: Area; children: ReactNode }) {
  const { me, canArea } = usePermissions();
  const v2 = useStaffUiVersion() === "v2"; // the current (v1) card keeps its text; v2 names the roles in the dashboard language
  if (!me) return null; // AppLayout shows the loader until permissions are known
  if (canArea(area)) return <>{children}</>;
  if (v2) {
    const roles = me.roles.map(roleLabel).join(t("common.listSeparator")) || "—";
    return (
      <StaffSurface className="flex flex-1 flex-col">
        <div data-screen="no-access-v2" className="flex flex-1 flex-col">
          <StaffTopBar title={t("requireArea.noAccess")} eyebrow={t("requireArea.yourRoleDoesnTInclude")} />
          <div className="p-5 lg:p-7">
            <Card className="mx-auto mt-10 flex max-w-[520px] flex-col items-center gap-2 px-6 py-10 text-center">
              <Lock size={28} aria-hidden="true" className="mb-2 text-ui-ink-muted" />
              <p className="m-0 text-sm font-semibold text-ui-ink">{t("requireArea.youDonTHavePermission")}</p>
              <p className="m-0 text-xs text-ui-ink-muted">
                {t(me.roles.length > 1 ? "requireArea.yourRolesLine" : "requireArea.yourRoleLine", { roles })} {t("requireArea.askAdmin")}
              </p>
              <Link to="/" className={`${btnClass("quiet")} mt-4`}>{t("requireArea.backToOverview")}</Link>
            </Card>
          </div>
        </div>
      </StaffSurface>
    );
  }
  return (
    <div>
      <TopBar title={t("requireArea.noAccess")} subtitle={t("requireArea.yourRoleDoesnTInclude")} />
      <div style={{ padding: 28 }}>
        <div className="ce-card" style={{ padding: "40px 24px", textAlign: "center", maxWidth: 520, margin: "40px auto" }}>
          <Lock size={28} style={{ color: "#4A6480", margin: "0 auto 12px", display: "block" }} />
          <p style={{ fontSize: 14, color: "#EDF2FA", fontWeight: 600 }}>{t("requireArea.youDonTHavePermission")}</p>
          <p style={{ fontSize: 12, color: "#4A6480", marginTop: 6 }}>
            {t("requireArea.yourRole")}{me.roles.length > 1 ? "s" : ""}: {(v2 ? me.roles.map(roleLabel) : me.roles).join(", ") || "—"}{t("requireArea.askAnAdministratorIfYou")}
          </p>
          <Link to="/" className="btn-secondary" style={{ display: "inline-flex", marginTop: 16 }}>{t("requireArea.backToOverview")}</Link>
        </div>
      </div>
    </div>
  );
}
