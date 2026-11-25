import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Activity, AlertTriangle, BookOpen, CheckCircle2, ChevronRight, ClipboardCheck, Download, FileText, GraduationCap,
  Receipt, ShieldAlert, UserPlus, Wallet,
} from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { TrendChart } from "@/components/charts/charts";
import { fmt } from "@/components/charts/chartTheme";
import { ErrorBox } from "@/components/lib/ui";
import { usePermissions } from "@/lib/permissions";
import { useGetOverviewQuery, type OverviewData } from "@/services/reportsApi";
import { currentLanguage, t, uiLocale } from "@/i18n";

/* ── helpers ─────────────────────────────────────────────────────────── */
function relTime(iso: string): string {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000; // negative = past
  const rtf = new Intl.RelativeTimeFormat(uiLocale(), { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), "second");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), "day");
  return new Date(iso).toLocaleDateString(uiLocale(), { day: "numeric", month: "short" });
}

const Card = ({ children, style }: { children: ReactNode; style?: React.CSSProperties }) => (
  <section className="ce-card" style={{ padding: 0, overflow: "hidden", ...style }}>{children}</section>
);

function CardHeader({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <header style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 18px", borderBottom: "1px solid var(--border-dim)" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h3 style={{ fontSize: 13, fontWeight: 600, color: "var(--text-100)" }}>{title}</h3>
        {hint && <p style={{ fontSize: 11, color: "var(--text-500)", marginTop: 2 }}>{hint}</p>}
      </div>
      {action}
    </header>
  );
}

/* ── Today strip: one card, metrics separated by hairlines ──────────── */
function TodayStrip({ today }: { today: OverviewData["today"] }) {
  const items: { key: string; label: string; value: string; dot?: string }[] = [];
  if (today.active_students !== undefined) items.push({ key: "a", label: t("overview.activeToday"), value: fmt(today.active_students) });
  if (today.online_now !== undefined) items.push({ key: "o", label: t("overview.onlineNow"), value: fmt(today.online_now), dot: "#34D399" });
  if (today.lectures_started !== undefined) items.push({ key: "l", label: t("overview.lecturesStartedToday"), value: fmt(today.lectures_started) });
  if (today.exam_submissions !== undefined) items.push({ key: "e", label: t("overview.examsSubmittedToday"), value: fmt(today.exam_submissions) });
  if (today.new_students !== undefined) items.push({ key: "n", label: t("overview.newStudentsToday"), value: fmt(today.new_students) });
  if (today.revenue_month !== undefined) items.push({ key: "r", label: t("overview.revenueMonth"), value: fmt(today.revenue_month) });
  if (!items.length) return null;
  return (
    <Card>
      <div className="today-strip" style={{ display: "grid", gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((it, i) => (
          <div key={it.key} style={{ padding: "16px 18px", borderInlineStart: i ? "1px solid var(--border-dim)" : "none", minWidth: 0 }}>
            <div style={{ fontSize: 11, color: "var(--text-500)", display: "flex", alignItems: "center", gap: 6, lineHeight: 1.35, minHeight: 15 }}>
              {it.dot && <span aria-hidden style={{ width: 7, height: 7, borderRadius: "50%", background: it.dot, boxShadow: `0 0 0 3px ${it.dot}33` }} />}
              {it.label}
            </div>
            <div style={{ fontSize: 26, fontWeight: 700, color: "var(--text-100)", marginTop: 6, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{it.value}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ── Inbox: everything that needs a person, one row each ────────────── */
interface InboxRow {
  key: string;
  icon: React.ElementType;
  color: string;
  title: string;
  context?: string;
  count: number;
  people?: { key: string | number; name: string | null; to?: string }[];
  to: string;
  cta: string;
}

function Inbox({ rows }: { rows: InboxRow[] }) {
  // keep the page's priority order (grading → approvals → follow-up → orders → violations)
  const open = rows.filter((r) => r.count > 0);
  const clear = rows.filter((r) => r.count === 0);
  return (
    <Card>
      <CardHeader title={t("overview.needsAttention")}
        hint={open.length ? t("overview.openItems", { count: open.reduce((s, r) => s + r.count, 0) }) : t("overview.nothingOpen")} />
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {open.map((r) => {
          const Icon = r.icon;
          const shown = (r.people ?? []).slice(0, 3);
          const more = r.count - shown.length;
          return (
            <li key={r.key} className="inbox-row" style={{ borderBottom: "1px solid var(--border-dim)" }}>
              <span style={{ width: 34, height: 34, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", background: `${r.color}1A`, color: r.color, flexShrink: 0 }}>
                <Icon size={16} />
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-100)" }}>{r.title}</div>
                {r.context && <div style={{ fontSize: 11, color: "var(--text-500)", marginTop: 2 }}>{r.context}</div>}
              </div>
              <div className="inbox-people" style={{ display: "flex", gap: 4, flexWrap: "wrap", minWidth: 0 }}>
                {shown.map((p) => p.to ? (
                  <Link key={p.key} to={p.to} className="person-chip"><bdi>{p.name ?? "—"}</bdi></Link>
                ) : <span key={p.key} className="person-chip"><bdi>{p.name ?? "—"}</bdi></span>)}
                {more > 0 && shown.length > 0 && <span className="person-chip" style={{ color: "var(--text-500)" }}>+{fmt(more)}</span>}
              </div>
              <span style={{ fontSize: 22, fontWeight: 700, color: "var(--text-100)", fontVariantNumeric: "tabular-nums", textAlign: "end" }}>{fmt(r.count)}</span>
              <Link to={r.to} className="inbox-cta" aria-label={`${r.cta}: ${r.title}`}>
                {r.cta} <ChevronRight size={13} className="flip-rtl" />
              </Link>
            </li>
          );
        })}
      </ul>
      {clear.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", padding: "12px 18px", fontSize: 12, color: "var(--text-500)" }}>
          <CheckCircle2 size={14} color="#34D399" />
          {clear.map((r) => <span key={r.key} className="badge badge-dim">{r.title}</span>)}
          <span>{t("overview.allClearShort")}</span>
        </div>
      )}
    </Card>
  );
}

/* ── Activity feed: grouped repeats, relative time, bidi-safe ───────── */
const FEED: Record<string, { icon: React.ElementType; color: string }> = {
  exam_submitted: { icon: FileText, color: "#3A8FE0" },
  registered: { icon: UserPlus, color: "#10B981" },
  order_pending: { icon: Receipt, color: "#F59E0B" },
  order_paid: { icon: Wallet, color: "#34D399" },
  order_cancelled: { icon: Receipt, color: "#8FA8CC" },
  download_tool_detected: { icon: Download, color: "#EF4444" },
  screenshot_attempt: { icon: ShieldAlert, color: "#EF4444" },
  adblock_detected: { icon: ShieldAlert, color: "#F59E0B" },
};
type FeedItem = OverviewData["feed"][number] & { repeat: number };

function groupFeed(items: OverviewData["feed"]): FeedItem[] {
  const out: FeedItem[] = [];
  for (const it of items) {
    const prev = out[out.length - 1];
    // consecutive identical events (same student, same kind, not an exam) collapse into "×N"
    if (prev && prev.type === it.type && prev.user_id === it.user_id && it.type !== "exam_submitted") prev.repeat += 1;
    else out.push({ ...it, repeat: 1 });
  }
  return out;
}

function FeedList({ items, profileLinks }: { items: OverviewData["feed"]; profileLinks: boolean }) {
  const rows = groupFeed(items).slice(0, 10);
  if (!rows.length) return <p style={{ padding: 18, fontSize: 12, color: "var(--text-500)" }}>{t("overview.noActivity")}</p>;
  return (
    <ol style={{ listStyle: "none", margin: 0, padding: "4px 0" }}>
      {rows.map((f, i) => {
        const meta = FEED[f.type] ?? { icon: Activity, color: "#8FA8CC" };
        const Icon = meta.icon;
        const who = f.name ?? `#${f.user_id}`;
        return (
          <li key={`${f.type}-${f.at}-${i}`} style={{ display: "grid", gridTemplateColumns: "28px minmax(0,1fr) auto", gap: 10, alignItems: "start", padding: "10px 18px" }}>
            <span style={{ width: 28, height: 28, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", background: `${meta.color}1A`, color: meta.color }}>
              <Icon size={13} />
            </span>
            <div style={{ minWidth: 0, fontSize: 12, lineHeight: 1.55 }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                {profileLinks
                  ? <Link to={`/students/${f.user_id}/profile`} style={{ color: "var(--text-100)", fontWeight: 600, textDecoration: "none" }}><bdi>{who}</bdi></Link>
                  : <strong style={{ color: "var(--text-100)" }}><bdi>{who}</bdi></strong>}
                {f.repeat > 1 && <span className="badge badge-red" style={{ fontSize: 9, padding: "1px 6px" }}>×{f.repeat}</span>}
              </div>
              <div style={{ color: "var(--text-500)" }}>
                {t(`overview.feedAction_${f.type}`, { amount: f.amount !== undefined ? fmt(f.amount) : "", defaultValue: f.type })}
                {f.title && <>{" "}<bdi style={{ color: "var(--text-300)" }}>{f.title}</bdi></>}
                {f.pct !== undefined && <>{" · "}<span style={{ color: "var(--text-300)", fontVariantNumeric: "tabular-nums" }}>{Math.round(f.pct)}%</span></>}
                {f.type === "exam_submitted" && f.pending && <span className="badge badge-amber" style={{ marginInlineStart: 6, fontSize: 9, padding: "1px 6px" }}>{t("overview.needsGrading")}</span>}
              </div>
            </div>
            <time dateTime={f.at} title={new Date(f.at).toLocaleString(uiLocale())} style={{ fontSize: 11, color: "var(--text-500)", whiteSpace: "nowrap" }}>{relTime(f.at)}</time>
          </li>
        );
      })}
    </ol>
  );
}

/* ── Page ───────────────────────────────────────────────────────────── */
export function OverviewPage() {
  const { data, isLoading, isError } = useGetOverviewQuery(undefined, { pollingInterval: 120_000 });
  const { canArea, me } = usePermissions();
  const name = (me?.full_name || "").trim();
  const hour = new Date().getHours();
  const greeting = hour < 12 ? t("overview.goodMorning") : hour < 18 ? t("overview.goodAfternoon") : t("overview.goodEvening");
  const dateLine = new Date().toLocaleDateString(uiLocale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const profileLinks = canArea("studentProfile");
  const a = data?.attention ?? {};
  const toProfile = (id: number) => (profileLinks ? `/students/${id}/profile` : undefined);

  const inbox: InboxRow[] = [];
  if (a.pending_grading) inbox.push({
    key: "grading", icon: ClipboardCheck, color: "#E4A832", title: t("overview.examsToGrade"), count: a.pending_grading.count,
    context: a.pending_grading.oldest_days ? t("overview.oldestWaiting", { count: a.pending_grading.oldest_days }) : undefined,
    people: a.pending_grading.items.map((x) => ({ key: x.attempt_id, name: x.name, to: `/exams/review/${x.user_id}?attempt=${x.attempt_id}` })),
    to: "/exams/review", cta: t("overview.startGrading"),
  });
  if (a.pending_students) inbox.push({
    key: "approvals", icon: GraduationCap, color: "#F59E0B", title: t("overview.pendingApprovals"), count: a.pending_students.count,
    people: a.pending_students.items.map((x) => ({ key: x.user_id, name: x.name, to: toProfile(x.user_id) })),
    to: "/students", cta: t("overview.review"),
  });
  if (a.at_risk) inbox.push({
    key: "risk", icon: AlertTriangle, color: "#EF4444", title: t("overview.studentsAtRisk"), count: a.at_risk.count,
    context: t("overview.atRiskContext"),
    people: a.at_risk.items.map((x) => ({ key: x.user_id, name: x.name, to: toProfile(x.user_id) })),
    to: "/reports", cta: t("overview.followUp"),
  });
  if (a.pending_orders) inbox.push({
    key: "orders", icon: Receipt, color: "#3A8FE0", title: t("overview.ordersToActivate"), count: a.pending_orders.count,
    context: a.pending_orders.count
      ? [a.pending_orders.with_proof ? t("overview.proofsWaiting", { count: a.pending_orders.with_proof }) : null,
        t("overview.ordersAmount", { amount: fmt(a.pending_orders.amount) })].filter(Boolean).join(" · ")
      : undefined,
    to: "/orders", cta: t("overview.activate"),
  });
  if (a.violations) inbox.push({
    key: "violations", icon: ShieldAlert, color: "#EF4444", title: t("overview.violations7d"), count: a.violations.count,
    context: a.violations.download_attempts ? t("overview.downloadAttempts", { count: a.violations.download_attempts, students: a.violations.students }) : undefined,
    to: "/behavior", cta: t("overview.inspect"),
  });

  const shortcuts = [
    canArea("courses") && { to: "/courses", icon: BookOpen, label: t("sidebar.courses") },
    canArea("students") && { to: "/students", icon: GraduationCap, label: t("sidebar.students") },
    canArea("exams") && { to: "/exams", icon: ClipboardCheck, label: t("sidebar.examsQuizzes") },
    canArea("reports") && { to: "/reports", icon: Activity, label: t("sidebar.reports") },
  ].filter(Boolean) as { to: string; icon: React.ElementType; label: string }[];

  return (
    <div>
      <TopBar title={t("overview.overview")} subtitle={t("overview.platformAtAGlance")} />
      <div className="overview-page" style={{ padding: 28, display: "grid", gap: 18 }}>
        <header style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
          <div>
            <p style={{ fontSize: 12, color: "var(--text-500)" }}>{dateLine}</p>
            <h2 style={{ fontSize: 22, fontWeight: 700, color: "var(--text-100)", fontFamily: "'Marion', Georgia, serif", marginTop: 2 }}>
              {greeting}{name ? <>{currentLanguage() === "ar" ? "، " : ", "}<bdi>{name}</bdi></> : null}
            </h2>
          </div>
          {shortcuts.length > 0 && (
            <nav aria-label={t("overview.shortcuts")} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {shortcuts.map((s) => (
                <Link key={s.to} to={s.to} className="btn-secondary" style={{ textDecoration: "none", fontSize: 12, padding: "7px 12px" }}>
                  <s.icon size={13} /> {s.label}
                </Link>
              ))}
            </nav>
          )}
        </header>

        {isError && <ErrorBox message={t("overview.loadError")} />}
        {isLoading && <div style={{ color: "var(--text-500)", fontSize: 13 }}>{t("overview.loading")}</div>}

        {data && <TodayStrip today={data.today} />}

        {data && (
          <div className="overview-grid">
            <div style={{ display: "grid", gap: 18, alignContent: "start", minWidth: 0 }}>
              {inbox.length > 0 && <Inbox rows={inbox} />}
              {data.trend && (
                <Card>
                  <CardHeader title={t("overview.activeStudents14")} hint={t("overview.trendHint")}
                    action={canArea("reports") ? <Link to="/reports" className="btn-secondary" style={{ fontSize: 11, padding: "4px 10px", textDecoration: "none" }}>{t("overview.fullReports")}</Link> : undefined} />
                  <div style={{ padding: "12px 14px 8px" }}>
                    <TrendChart data={data.trend} dataKey="active_students" label={t("overview.activeStudents14")} height={200} />
                  </div>
                </Card>
              )}
            </div>
            <Card style={{ alignSelf: "start" }}>
              <CardHeader title={t("overview.recentActivity")}
                action={canArea("behavior") ? <Link to="/behavior" style={{ fontSize: 11, color: "var(--blue-400)", textDecoration: "none" }}>{t("overview.viewAll")}</Link> : undefined} />
              <FeedList items={data.feed} profileLinks={profileLinks} />
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
