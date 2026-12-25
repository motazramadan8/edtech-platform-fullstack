import { NavLink } from "react-router-dom";
import {
  LayoutDashboard, BookOpen, GraduationCap,
  Users, BarChart3, Settings, LogOut, FileText, Receipt, Library, ListChecks, Activity } from "lucide-react";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { logout } from "@/services/authSlice";
import { endSession } from "@/lib/session";
import { LanguageToggle } from "@/components/LanguageToggle";
import { BRAND } from "@client/brand";
import { usePermissions } from "@/lib/permissions";
import type { Area } from "@/lib/access";
import { SupportedByKhatwa } from "@/components/layout/SupportedByKhatwa";
import { useClientConfigQuery } from "@/services/configApi";
import { isFlagOn, type FlagName } from "@/lib/flags";
import { useFeatureOff, type FeatureKey } from "@/lib/features";
import { t } from "@/i18n";

const nav: { to: string; icon: typeof LayoutDashboard; label: string; area: Area; flag?: FlagName; feature?: FeatureKey }[] = [
  { to: "/",          icon: LayoutDashboard, label: t("sidebar.overview"),            area: "overview"     },
  { to: "/courses",   icon: BookOpen,         label: t("sidebar.courses"),             area: "courses"      },
  { to: "/library",   icon: Library,          label: t("sidebar.contentLibrary"),     area: "library"      },
  { to: "/question-bank", icon: ListChecks,   label: t("sidebar.questionBank"),       area: "questionBank" },
  { to: "/exams",     icon: FileText,         label: t("sidebar.examsQuizzes"),     area: "exams", feature: "exams" },
  { to: "/students",  icon: GraduationCap,    label: t("sidebar.students"),            area: "students"     },
  { to: "/orders",    icon: Receipt,          label: t("sidebar.ordersSales"),      area: "orders", feature: "online_sales" },
  { to: "/staff",     icon: Users,            label: t("sidebar.staffPermissions"), area: "staff"        },
  { to: "/reports",   icon: BarChart3,        label: t("sidebar.reports"),             area: "reports"      },
  { to: "/behavior",  icon: Activity,         label: t("sidebar.behaviorTracking"), area: "behavior", flag: "behavior_tracking", feature: "student_tracking" },
  { to: "/settings",  icon: Settings,         label: t("sidebar.settings"),            area: "settings"     },
];

export function Sidebar() {
  const dispatch = useAppDispatch();
  const { canArea, me } = usePermissions();
  const isOff = useFeatureOff();
  const { data: clientConfig } = useClientConfigQuery();
  const { user, refreshToken } = useAppSelector((s) => s.auth);

  async function handleLogout() {
    dispatch(logout());
    // Revokes the token and reloads into /login so no cached data/permissions of this user survive.
    await endSession(refreshToken);
  }

  return (
    <aside style={{
      position: "fixed", insetInlineStart: 0, top: 0, width: 220, height: "100vh",
      background: "linear-gradient(180deg, #0A1422 0%, #0C1728 100%)",
      borderInlineEnd: "1px solid #1A2E48",
      display: "flex", flexDirection: "column", zIndex: 30,
    }}>
      {/* Logo */}
      <div style={{
        padding: "24px 18px 20px",
        borderBottom: "1px solid #1A2E48",
      }}>
        {/* Captain icon */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{
            width: 38, height: 38, borderRadius: 10, flexShrink: 0,
            background: "linear-gradient(135deg, #1A5FA0 0%, #0E3D75 100%)",
            boxShadow: "0 0 16px rgba(26,95,160,0.4)",
            display: "flex", alignItems: "center", justifyContent: "center",
            position: "relative",
          }}>
            {/* Captain icon SVG */}
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
              <path d="M12 2L4 7v5c0 5 3.5 9.7 8 11 4.5-1.3 8-6 8-11V7L12 2z" fill="rgba(255,255,255,0.15)" stroke="white" strokeWidth="1.5" strokeLinejoin="round"/>
              <path d="M9 12l2 2 4-4" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
            {/* Gold dot */}
            <div style={{
              position: "absolute", top: -3, insetInlineEnd: -3,
              width: 8, height: 8, borderRadius: "50%",
              background: "#C99020", border: "2px solid #0A1422"
            }} />
          </div>
          <div>
            <div style={{
              fontFamily: "'Marion', Georgia, serif",
              fontWeight: 700, fontSize: 13,
              color: "#EDF2FA", letterSpacing: 0.3, lineHeight: 1.1,
            }}>
              {BRAND.name.primary} {BRAND.name.accent}
            </div>
            <div style={{ fontSize: 10, color: "#4A6480", marginTop: 2, letterSpacing: 0.5 }}>
              {t("sidebar.adminDashboard")}
            </div>
          </div>
        </div>

        {/* Gold accent */}
        <div style={{
          marginTop: 16, height: 1,
          background: "linear-gradient(90deg, #C99020 0%, rgba(201,144,32,0.3) 60%, transparent 100%)",
        }} />
      </div>

      {/* Navigation */}
      <nav style={{ flex: 1, overflowY: "auto", padding: "12px 10px" }}>
        <div style={{ fontSize: 10, fontWeight: 600, color: "#2E5080", letterSpacing: 1, padding: "6px 10px 8px", textTransform: "uppercase" }}>
          {t("sidebar.navigation")}
        </div>
        {nav.filter((item) => canArea(item.area) && (!item.flag || isFlagOn(clientConfig?.flags, item.flag)) && !isOff(item.feature)).map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            end={to === "/"}
            className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
          >
            <Icon size={15} style={{ flexShrink: 0 }} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      {/* User footer */}
      <div style={{ borderTop: "1px solid #1A2E48", padding: "14px 10px 12px" }}>
        <div style={{
          display: "flex", alignItems: "center", gap: 10,
          padding: "8px 10px", borderRadius: 10,
          background: "rgba(255,255,255,0.03)",
          border: "1px solid #1A2E48",
          marginBottom: 6,
        }}>
          <div style={{
            width: 30, height: 30, borderRadius: 8, flexShrink: 0,
            background: "linear-gradient(135deg, #1A5FA0, #0E3D75)",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 12, fontWeight: 700, color: "white",
          }}>
            {user?.phone_number?.[0] ?? "S"}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: "#EDF2FA", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {user?.phone_number ?? t("sidebar.staff")}
            </div>
            <div style={{ fontSize: 10, color: "#4A6480" }}>
              {me?.is_superuser ? t("sidebar.superuser") : me?.roles.join(t("common.listSeparator")) || t("sidebar.staff")}
            </div>
          </div>
        </div>

        <div style={{ marginBottom: 6 }}><LanguageToggle compact /></div>
        <button
          onClick={handleLogout}
          className="nav-item"
          style={{ width: "100%", border: "none", background: "none", textAlign: "start" }}
          onMouseEnter={(e) => { e.currentTarget.style.color = "#FCA5A5"; e.currentTarget.style.background = "rgba(239,68,68,0.08)"; }}
          onMouseLeave={(e) => { e.currentTarget.style.color = ""; e.currentTarget.style.background = ""; }}
        >
          <LogOut size={14} />
          <span>{t("sidebar.signOut")}</span>
        </button>
        {/* no wrapper: with the signature off nothing may stay here (its margin moved the foot up) */}
        <SupportedByKhatwa className="mt-[8px] justify-center text-[color:var(--text-500)]" />
      </div>
    </aside>
  );
}
