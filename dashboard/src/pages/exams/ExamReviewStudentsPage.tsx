import { useState } from "react";
import { Link, Navigate, NavLink, useNavigate } from "react-router-dom";
import { ClipboardCheck, GraduationCap, Search, Settings2 } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import { useGetReviewStudentsQuery, type ReviewStudent } from "@/services/academicApi";
import { t } from "@/i18n";
import { formatDate, pctBadge } from "@/lib/academic";
import { useStaffUiVersion } from "@/lib/uiVersion";
import { Empty } from "@/components/lib/ui";
import { ExamReviewStudentsV2 } from "./v2/ExamReviewStudentsV2";

/** /exams → the grading list when the user may review attempts, otherwise exam management. */
export function ExamsHome() {
  const { canArea } = usePermissions();
  return <Navigate to={canArea("examReview") ? "/exams/review" : "/exams/manage"} replace />;
}

/** Tabs shared by the review list and the (pre-existing) exam management page. */
export function ExamsTabs() {
  const { canArea } = usePermissions();
  const tabs = [
    canArea("examReview") && { to: "/exams/review", label: t("examReview.tabReview"), icon: ClipboardCheck },
    canArea("examManage") && { to: "/exams/manage", label: t("examReview.tabManage"), icon: Settings2 },
  ].filter(Boolean) as { to: string; label: string; icon: typeof ClipboardCheck }[];
  if (tabs.length < 2) return null;
  return (
    <div role="tablist" style={{ display: "inline-flex", borderRadius: 10, border: "1px solid var(--border-dim)", overflow: "hidden", marginBottom: 20 }}>
      {tabs.map(({ to, label, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          role="tab"
          style={({ isActive }) => ({
            display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 16px", fontSize: 12, fontWeight: 600,
            textDecoration: "none",
            background: isActive ? "linear-gradient(135deg, #1A5FA0, #0E3D75)" : "transparent",
            color: isActive ? "white" : "var(--text-500)",
          })}
        >
          <Icon size={13} /> {label}
        </NavLink>
      ))}
    </div>
  );
}

const COLS = "auto minmax(0,1fr) 110px 110px 90px 150px";
const STATUS_FILTERS = [
  { key: "pending", label: () => t("examReview.needsGrading") },
  { key: "all", label: () => t("examReview.allStudents") },
  { key: "reviewed", label: () => t("examReview.upToDate") },
] as const;

function StudentRow({ s }: { s: ReviewStudent }) {
  const navigate = useNavigate();
  const open = () => navigate(`/exams/review/${s.user_id}`);
  return (
    <div
      className="ce-row"
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => { if (e.key === "Enter") open(); }}
      style={{ display: "grid", gridTemplateColumns: COLS, alignItems: "center", gap: 16, cursor: "pointer" }}
    >
      <div style={{
        width: 36, height: 36, borderRadius: 10, background: "linear-gradient(135deg, #1A5FA0, #0E3D75)",
        display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 700, color: "white",
      }}>
        {s.name?.[0] ?? "?"}
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-100)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.name}</div>
        <div style={{ fontSize: 11, color: "var(--text-500)", marginTop: 2 }}>
          <bdi>{[s.grade, s.phone].filter(Boolean).join(" · ") || "—"}</bdi>
        </div>
      </div>
      <div>
        {s.pending_count > 0
          ? <span className="badge badge-amber">{t("examReview.pendingCount", { count: s.pending_count })}</span>
          : <span className="badge badge-green">{t("examReview.allGraded")}</span>}
      </div>
      <div style={{ fontSize: 12, color: "var(--text-300)" }}>{t("examReview.attemptsCount", { count: s.attempts_count })}</div>
      <div>{pctBadge(s.avg_pct)}</div>
      <div style={{ fontSize: 11, color: "var(--text-500)" }}>{formatDate(s.last_submitted_at)}</div>
    </div>
  );
}

/**
 * The staff_ui_v2 switch (docs/design/redesign.md §3.2, §6.2): the redesigned screen for 'v2', the current one
 * otherwise. Until the server config answers, a loading line: never the current screen first and then the new one.
 */
export function ExamReviewStudentsPage() {
  const version = useStaffUiVersion();
  if (version === "loading") return <div aria-busy="true"><Empty>{t("examReview.loading")}</Empty></div>;
  if (version === "v2") return <ExamReviewStudentsV2 />;
  return <ExamReviewStudentsV1 />;
}

function ExamReviewStudentsV1() {
  const [status, setStatus] = useState<string>("pending");
  const [search, setSearch] = useState("");
  const [page, setPage] = usePage(`${status}|${search}`);
  const { data, isLoading, isFetching, isError } = useGetReviewStudentsQuery({
    page, status, search: search.trim() || undefined,
  });

  return (
    <div>
      <TopBar title={t("sidebar.examsQuizzes")} subtitle={t("examReview.subtitle")} />
      <div style={{ padding: 28 }}>
        <ExamsTabs />

        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20, flexWrap: "wrap" }}>
          <div role="group" aria-label={t("examReview.filter")} style={{ display: "flex", borderRadius: 10, border: "1px solid var(--border-dim)", overflow: "hidden" }}>
            {STATUS_FILTERS.map(({ key, label }) => (
              <button
                key={key}
                aria-pressed={status === key}
                onClick={() => setStatus(key)}
                style={{
                  padding: "8px 16px", fontSize: 12, fontWeight: 600, border: "none", cursor: "pointer",
                  fontFamily: "'Alexandria', sans-serif",
                  background: status === key ? "linear-gradient(135deg, #1A5FA0, #0E3D75)" : "transparent",
                  color: status === key ? "white" : "var(--text-500)",
                }}
              >
                {label()}
              </button>
            ))}
          </div>
          <div style={{ position: "relative", flex: 1, maxWidth: 320 }}>
            <Search size={13} style={{ position: "absolute", insetInlineStart: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-500)" }} />
            <input
              className="ce-input"
              style={{ paddingInlineStart: 34 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("examReview.searchStudents")}
              aria-label={t("examReview.searchStudents")}
            />
          </div>
          {data && (
            <span style={{ fontSize: 12, color: "var(--text-500)", marginInlineStart: "auto" }}>
              {t("examReview.studentsCount", { count: data.count })}
            </span>
          )}
        </div>

        <div className="ce-card" style={{ overflow: "hidden", opacity: isFetching && !isLoading ? 0.7 : 1 }}>
          <div style={{
            display: "grid", gridTemplateColumns: COLS, gap: 16, padding: "10px 20px",
            borderBottom: "1px solid var(--border-dim)", fontSize: 10, fontWeight: 700, color: "var(--border-bright)",
            textTransform: "uppercase", letterSpacing: 0.8,
          }}>
            <div />
            <div>{t("examReview.student")}</div>
            <div>{t("examReview.status")}</div>
            <div>{t("examReview.attempts")}</div>
            <div>{t("examReview.average")}</div>
            <div>{t("examReview.lastSubmission")}</div>
          </div>
          {isLoading ? (
            <div style={{ textAlign: "center", padding: "48px 20px", color: "var(--text-500)" }}>{t("examReview.loading")}</div>
          ) : isError ? (
            <div style={{ textAlign: "center", padding: "48px 20px", color: "#FCA5A5" }}>{t("examReview.loadError")}</div>
          ) : !data?.results.length ? (
            <div style={{ textAlign: "center", padding: "48px 20px", color: "var(--text-500)" }}>
              <GraduationCap size={32} style={{ margin: "0 auto 12px", opacity: 0.3, display: "block" }} />
              {status === "pending" ? t("examReview.nothingToGrade") : t("examReview.noStudents")}
              {status === "pending" && (
                <div style={{ marginTop: 10 }}>
                  <Link to="#" onClick={(e) => { e.preventDefault(); setStatus("all"); }} style={{ color: "var(--blue-400)", fontSize: 12 }}>
                    {t("examReview.showAllStudents")}
                  </Link>
                </div>
              )}
            </div>
          ) : data.results.map((s) => <StudentRow key={s.user_id} s={s} />)}
          {data && <Pager page={data.page ?? page} total={data.count} onChange={setPage} label={t("examReview.studentsLabel")} />}
        </div>
      </div>
    </div>
  );
}
