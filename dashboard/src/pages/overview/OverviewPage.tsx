import { useNavigate } from "react-router-dom";
import {
  GraduationCap, BookOpen, Activity, AlertTriangle,
  CheckCircle2, ArrowRight, BarChart3, Users, Receipt,
} from "lucide-react";
import { usePermissions } from "@/lib/permissions";
import type { Area } from "@/lib/access";
import { TopBar } from "@/components/layout/TopBar";
import { useGetDashboardStatsQuery } from "@/services/reportsApi";
import { useGetStudentsQuery } from "@/services/studentsApi";
import { formatDate, formatDuration } from "@/lib/utils";
import { t } from "@/i18n";

interface StatCardProps {
  icon: React.ElementType;
  label: string;
  value: string | number;
  sub?: string;
  accent: string;
  glow: string;
}

function StatCard({ icon: Icon, label, value, sub, accent, glow }: StatCardProps) {
  return (
    <div className="stat-card">
      {/* Background glow */}
      <div style={{
        position: "absolute", top: 0, insetInlineEnd: 0,
        width: 100, height: 100, borderRadius: "50%",
        background: glow, filter: "blur(30px)", opacity: 0.6,
        pointerEvents: "none",
      }} />

      <div style={{ position: "relative", zIndex: 1 }}>
        <div style={{
          width: 42, height: 42, borderRadius: 12,
          background: `${accent}22`,
          border: `1px solid ${accent}44`,
          display: "flex", alignItems: "center", justifyContent: "center",
          marginBottom: 14, color: accent,
        }}>
          <Icon size={20} />
        </div>
        <div style={{
          fontSize: 28, fontWeight: 800, color: "#EDF2FA",
          fontFamily: "'Alexandria', sans-serif", lineHeight: 1, marginBottom: 4,
        }}>
          {value}
        </div>
        <div style={{ fontSize: 12, color: "#4A6480", fontWeight: 500 }}>{label}</div>
        {sub && <div style={{ fontSize: 11, color: "#2E5080", marginTop: 2 }}>{sub}</div>}
      </div>
    </div>
  );
}

const quickActions: { icon: React.ElementType; label: string; to: string; color: string; area: Area }[] = [
  { icon: GraduationCap, label: t("overview.reviewPendingStudents"),   to: "/students",  color: "#F59E0B", area: "students" },
  { icon: BookOpen,      label: t("overview.manageCoursesContent"),  to: "/courses",   color: "#3A8FE0", area: "courses"  },
  { icon: Receipt,       label: t("overview.ordersSales"),            to: "/orders",    color: "#A78BFA", area: "orders"   },
  { icon: Users,         label: t("overview.staffUserManagement"),     to: "/staff",     color: "#10B981", area: "staff"    },
  { icon: Activity,      label: t("overview.behaviorTracking"),         to: "/behavior",  color: "#C99020", area: "behavior" },
  { icon: BarChart3,     label: t("overview.analyticsReports"),       to: "/reports",   color: "#A78BFA", area: "reports"  },
];

export function OverviewPage() {
  const navigate = useNavigate();
  const { canArea, can } = usePermissions();
  const canStudents = can("students.view_generalsecondarystudent");
  const { data: stats, isLoading } = useGetDashboardStatsQuery();
  const { data: pending } = useGetStudentsQuery({ status: "pending" }, { skip: !canStudents });

  const val = (n?: number) => isLoading ? "—" : (n ?? 0);
  const tiles = [
    stats?.total_students !== undefined && (
      <StatCard key="students" icon={GraduationCap} label={t("overview.totalStudents")} value={val(stats.total_students)}
        accent="#3A8FE0" glow="rgba(26,95,160,0.3)" />
    ),
    stats?.pending_students !== undefined && (
      <StatCard key="pending" icon={AlertTriangle} label={t("overview.pendingApproval")} value={val(stats.pending_students)}
        accent="#F59E0B" glow="rgba(245,158,11,0.2)" />
    ),
    stats?.active_courses !== undefined && (
      <StatCard key="courses" icon={BookOpen} label={t("overview.activeCourses")} value={val(stats.active_courses)}
        sub={t("overview.ofTotal", { n: stats.total_courses ?? 0 })} accent="#10B981" glow="rgba(16,185,129,0.2)" />
    ),
    stats?.total_sessions_today !== undefined && (
      <StatCard key="sessions" icon={Activity} label={t("overview.sessionsToday")} value={val(stats.total_sessions_today)}
        sub={t("overview.avgSession", { time: formatDuration(stats.avg_session_duration ?? 0) })} accent="#C99020" glow="rgba(201,144,32,0.2)" />
    ),
    stats?.pending_orders !== undefined && (
      <StatCard key="orders" icon={Receipt} label={t("overview.pendingOrders")} value={val(stats.pending_orders)}
        sub={t("overview.approvedN", { n: stats.paid_orders ?? 0 })} accent="#A78BFA" glow="rgba(167,139,250,0.2)" />
    ),
  ].filter(Boolean);
  const actions = quickActions.filter((a) => canArea(a.area));

  return (
    <div>
      <TopBar title={t("overview.overview")} subtitle={t("overview.platformAtAGlance")} />

      <div style={{ padding: "28px 28px" }}>

        {/* ── Stat cards (only the figures this user's roles may see) ── */}
        {tiles.length > 0 && (
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(tiles.length, 4)}, 1fr)`, gap: 16, marginBottom: 24 }}>
            {tiles}
          </div>
        )}

        {/* ── Bottom row ─────────────────────────────── */}
        <div style={{ display: "grid", gridTemplateColumns: canStudents ? "1fr 320px" : "320px", gap: 16 }}>

          {/* Pending students */}
          {canStudents && <div className="ce-card" style={{ overflow: "hidden" }}>
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "16px 20px", borderBottom: "1px solid #1A2E48",
            }}>
              <div>
                <h3 style={{ fontSize: 14, fontWeight: 600, color: "#EDF2FA" }}>{t("overview.pendingApprovals")}</h3>
                <p style={{ fontSize: 11, color: "#4A6480", marginTop: 2 }}>{t("overview.studentsAwaitingReview")}</p>
              </div>
              {(pending?.count ?? 0) > 0 && (
                <span className="badge badge-amber">{pending!.count} {t("overview.waiting")}</span>
              )}
            </div>

            {!pending?.results?.length ? (
              <div style={{
                display: "flex", alignItems: "center", gap: 10,
                padding: "24px 20px", color: "#4A6480", fontSize: 13,
              }}>
                <CheckCircle2 size={16} style={{ color: "#10B981" }} />
                {t("overview.allStudentsHaveBeenReviewed")}
              </div>
            ) : (
              <>
                {pending.results.slice(0, 6).map((s) => (
                  <div key={s.id} className="ce-row">
                    <div style={{
                      width: 34, height: 34, borderRadius: 10, flexShrink: 0,
                      background: "linear-gradient(135deg, #1A5FA0, #0E3D75)",
                      display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: 13, fontWeight: 700, color: "white",
                    }}>
                      {s.first_name?.[0] ?? "?"}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500, color: "#EDF2FA", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {s.full_name}
                      </div>
                      <div style={{ fontSize: 11, color: "#4A6480" }}>{s.personal_phone}</div>
                    </div>
                    <span className="badge badge-dim" style={{ fontSize: 10 }}>{s.academic_grade}</span>
                    <div style={{ fontSize: 11, color: "#2E5080" }}>{formatDate(s.created_at)}</div>
                  </div>
                ))}
                <button
                  onClick={() => navigate("/students")}
                  style={{
                    width: "100%", padding: "13px 20px", background: "none",
                    border: "none", borderTop: "1px solid #1A2E48",
                    color: "#2273C4", fontSize: 12, fontWeight: 600,
                    cursor: "pointer", display: "flex", alignItems: "center",
                    justifyContent: "center", gap: 6, transition: "color 0.2s",
                    fontFamily: "'Alexandria', sans-serif",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.color = "#3A8FE0")}
                  onMouseLeave={(e) => (e.currentTarget.style.color = "#2273C4")}
                >
                  {t("overview.viewAllStudents")}{" "}<ArrowRight size={13} />
                </button>
              </>
            )}
          </div>}

          {/* Quick actions */}
          <div className="ce-card" style={{ overflow: "hidden" }}>
            <div style={{ padding: "16px 20px", borderBottom: "1px solid #1A2E48" }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, color: "#EDF2FA" }}>{t("overview.quickActions")}</h3>
              <p style={{ fontSize: 11, color: "#4A6480", marginTop: 2 }}>{t("overview.jumpToAnySection")}</p>
            </div>
            <div style={{ padding: "8px" }}>
              {actions.length === 0 && (
                <p style={{ fontSize: 12, color: "#4A6480", padding: "10px 12px" }}>{t("overview.noSectionsAreAvailableFor")}</p>
              )}
              {actions.map(({ icon: Icon, label, to, color }) => (
                <button
                  key={to}
                  onClick={() => navigate(to)}
                  style={{
                    width: "100%", display: "flex", alignItems: "center", gap: 12,
                    padding: "10px 12px", borderRadius: 10, border: "none",
                    background: "none", cursor: "pointer", textAlign: "start",
                    transition: "background 0.15s", fontFamily: "'Alexandria', sans-serif",
                    color: "#8FA8CC",
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = "#152640"; e.currentTarget.style.color = "#EDF2FA"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = "none"; e.currentTarget.style.color = "#8FA8CC"; }}
                >
                  <div style={{
                    width: 30, height: 30, borderRadius: 8,
                    background: `${color}18`, border: `1px solid ${color}30`,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    flexShrink: 0, color,
                  }}>
                    <Icon size={14} />
                  </div>
                  <span style={{ fontSize: 12, fontWeight: 500 }}>{label}</span>
                  <ArrowRight size={12} style={{ marginInlineStart: "auto", opacity: 0.4 }} />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
