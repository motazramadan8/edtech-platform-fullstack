import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Lock } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { usePermissions } from "@/lib/permissions";
import type { Area } from "@/lib/access";
import { t } from "@/i18n";
import { roleLabel } from "@/lib/roles";

/** Route guard: renders the page only when the user's roles grant access to `area`. */
export function RequireArea({ area, children }: { area: Area; children: ReactNode }) {
  const { me, canArea } = usePermissions();
  if (!me) return null; // AppLayout shows the loader until permissions are known
  if (canArea(area)) return <>{children}</>;
  return (
    <div>
      <TopBar title={t("requireArea.noAccess")} subtitle={t("requireArea.yourRoleDoesnTInclude")} />
      <div style={{ padding: 28 }}>
        <div className="ce-card" style={{ padding: "40px 24px", textAlign: "center", maxWidth: 520, margin: "40px auto" }}>
          <Lock size={28} style={{ color: "#4A6480", margin: "0 auto 12px", display: "block" }} />
          <p style={{ fontSize: 14, color: "#EDF2FA", fontWeight: 600 }}>{t("requireArea.youDonTHavePermission")}</p>
          <p style={{ fontSize: 12, color: "#4A6480", marginTop: 6 }}>
            {t(me.roles.length > 1 ? "requireArea.yourRoles" : "requireArea.yourRole")}: {me.roles.map(roleLabel).join(t("common.listSeparator")) || "—"}{t("requireArea.askAnAdministratorIfYou")}
          </p>
          <Link to="/" className="btn-secondary" style={{ display: "inline-flex", marginTop: 16 }}>{t("requireArea.backToOverview")}</Link>
        </div>
      </div>
    </div>
  );
}
