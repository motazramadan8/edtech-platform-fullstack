/**
 * The redesigned staff home (docs/design/redesign.md §3.2, plan PR 18), shown for staff_ui_v2 = 'v2' only
 * (OverviewPage picks it). Light by default, dark by the staff member's choice (StaffSurface).
 *
 * Presentation only: the same overview call as the current page (same polling), the same area checks for its
 * links, and nothing the endpoint does not return. Every block shows only when its key is in the answer, and
 * the server includes a key only for a role that may see it (backend/dashboard_api/overview_views.py), exactly as
 * on the current page. Mockup elements with no data (week-over-week changes, lecture views per day, completion
 * per course) are left out until data PR D7.
 *
 * Order figures (revenue, paid orders, orders to activate) live in one block, SalesBlock, so that it can be
 * hidden as a whole when the online-sales module is off (docs/design/all-modules-behind-flags.md §8.1).
 */
import type { ElementType, ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Activity, AlertTriangle, BookOpen, CheckCircle2, ChevronLeft, ClipboardCheck, Download, FileText, GraduationCap, Moon,
  PlayCircle, Receipt, ShieldAlert, Sun, UserPlus, Users, Wallet, Wifi,
} from "lucide-react";
import { fmt, shortDate } from "@/components/charts/chartTheme";
import { StaffSurface } from "@/components/StaffSurface";
import { currentLanguage, t, uiLocale } from "@/i18n";
import { usePermissions } from "@/lib/permissions";
import { useStaffTheme } from "@/lib/uiVersion";
import { cn } from "@/lib/utils";
import { useGetOverviewQuery, type OverviewData } from "@/services/reportsApi";
import { btnClass, FOCUS } from "@/pages/courses/v2/styles";
import { Alert, Btn, Card, CardTitle, Chip, Muted } from "@/pages/courses/v2/ui";
import { groupFeed, relTime } from "../feed";

type Tone = "primary" | "accent" | "good" | "warn" | "bad" | "neutral";
const ICON_TONE: Record<Tone, string> = {
  primary: "bg-ui-tint-primary text-ui-primary-ink",
  accent: "bg-ui-tint-accent text-ui-accent-ink",
  good: "bg-ui-good-bg text-ui-good",
  warn: "bg-ui-warn-bg text-ui-warn",
  bad: "bg-ui-bad-bg text-ui-bad",
  neutral: "bg-ui-sunken text-ui-ink-soft",
};

function IconBox({ icon: Icon, tone, size = "md" }: { icon: ElementType; tone: Tone; size?: "md" | "sm" }) {
  return (
    <span aria-hidden="true" className={cn("flex shrink-0 items-center justify-center", ICON_TONE[tone],
      size === "md" ? "h-10 w-10 rounded-xl" : "h-8 w-8 rounded-lg")}>
      <Icon size={size === "md" ? 18 : 15} />
    </span>
  );
}

const NUM = "font-ui-display font-bold tabular-nums text-ui-ink";

/* ── Today's numbers: one tile per key the server sent ─────────────────── */
function TodayNumbers({ today }: { today: OverviewData["today"] }) {
  const tiles: { key: string; icon: ElementType; tone: Tone; label: string; value?: number }[] = [
    { key: "active_students", icon: Users, tone: "primary", label: t("overview.activeToday"), value: today.active_students },
    { key: "online_now", icon: Wifi, tone: "good", label: t("overview.onlineNow"), value: today.online_now },
    { key: "new_students", icon: UserPlus, tone: "accent", label: t("overview.newStudentsToday"), value: today.new_students },
    { key: "exam_submissions", icon: FileText, tone: "primary", label: t("overview.examsSubmittedToday"), value: today.exam_submissions },
    { key: "lectures_started", icon: PlayCircle, tone: "accent", label: t("overview.lecturesStartedToday"), value: today.lectures_started },
  ];
  const shown = tiles.filter((x) => x.value !== undefined);
  if (!shown.length) return null;
  return (
    <section aria-label={t("staffHomeV2.todayNumbers")} data-block="today"
      className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4">
      {shown.map((x) => (
        <div key={x.key} data-tile={x.key} className="flex items-center gap-3.5 rounded-2xl border border-ui-line bg-ui-card px-5 py-4">
          <IconBox icon={x.icon} tone={x.tone} />
          <div className="min-w-0">
            <p className="m-0 text-[13px] leading-snug text-ui-ink-muted">{x.label}</p>
            <p className={cn("m-0 mt-1 text-[26px] leading-none", NUM)}>{fmt(x.value)}</p>
          </div>
        </div>
      ))}
    </section>
  );
}

/* ── Sales: every order figure in one block (hidden as a whole later, with online sales off) ─────── */
function SalesBlock({ today, pending }: { today: OverviewData["today"]; pending: OverviewData["attention"]["pending_orders"] }) {
  const revenue = today.revenue_month;
  const paid = today.paid_orders_month;
  if (revenue === undefined && paid === undefined && !pending) return null;
  return (
    <Card className="overflow-hidden">
      <div data-block="sales">
        <CardTitle>{t("staffHomeV2.sales")}</CardTitle>
        <div className="flex flex-col gap-4 px-5 py-4">
          {revenue !== undefined && (
            <div className="flex items-center gap-3.5">
              <IconBox icon={Wallet} tone="good" />
              <div className="min-w-0">
                <p className="m-0 text-[13px] text-ui-ink-muted">{t("overview.revenueMonth")}</p>
                <p className={cn("m-0 mt-1 text-[26px] leading-none", NUM)}>{fmt(revenue)}</p>
                {paid !== undefined && <p className="m-0 mt-1.5 text-[13px] text-ui-ink-soft">{t("overview.paidOrdersMonth", { count: paid })}</p>}
              </div>
            </div>
          )}
          {revenue === undefined && paid !== undefined && <Muted>{t("overview.paidOrdersMonth", { count: paid })}</Muted>}
          {pending && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl bg-ui-sunken px-4 py-3">
              <IconBox icon={Receipt} tone={pending.count ? "warn" : "neutral"} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="m-0 text-sm font-semibold text-ui-ink">{t("overview.ordersToActivate")}</p>
                {pending.count > 0 && (
                  <p className="m-0 mt-0.5 text-xs text-ui-ink-muted">
                    {[pending.with_proof ? t("overview.proofsWaiting", { count: pending.with_proof }) : null,
                      t("overview.ordersAmount", { amount: fmt(pending.amount) })].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              <span className={cn("text-xl", NUM)}>{fmt(pending.count)}</span>
              {pending.count > 0 && (
                <Link to="/orders" className={btnClass("tint", "sm")} aria-label={`${t("overview.activate")}: ${t("overview.ordersToActivate")}`}>
                  {t("overview.activate")}
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

/* ── Needs action: one row per waiting kind, with the first names ──────── */
interface ActionRow {
  key: string;
  icon: ElementType;
  tone: Tone;
  title: string;
  context?: string;
  count: number;
  people?: { key: string | number; name: string | null; to?: string }[];
  to: string;
  cta: string;
}

function NeedsAction({ rows }: { rows: ActionRow[] }) {
  const open = rows.filter((r) => r.count > 0);
  const clear = rows.filter((r) => r.count === 0);
  const waiting = open.reduce((s, r) => s + r.count, 0);
  return (
    <Card className="overflow-hidden">
      <div data-block="needs-action">
        <CardTitle actions={<span className="text-[13px] text-ui-ink-muted">{open.length ? t("overview.openItems", { count: waiting }) : t("overview.nothingOpen")}</span>}>
          {t("staffHomeV2.needsAction")}
        </CardTitle>
        {open.length > 0 && (
          <ul className="m-0 list-none p-0">
            {open.map((r) => {
              const shown = (r.people ?? []).slice(0, 3);
              const more = r.count - shown.length;
              return (
                <li key={r.key} data-row={r.key} className="flex flex-wrap items-center gap-3.5 border-b border-ui-line px-5 py-4 last:border-b-0">
                  <IconBox icon={r.icon} tone={r.tone} />
                  <div className="min-w-[180px] flex-1">
                    <p className="m-0 text-sm font-semibold text-ui-ink">
                      <span className={cn("me-1.5", NUM)}>{fmt(r.count)}</span>{r.title}
                    </p>
                    {r.context && <p className="m-0 mt-0.5 text-xs text-ui-ink-muted">{r.context}</p>}
                    {shown.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {shown.map((p) => p.to ? (
                          <Link key={p.key} to={p.to} className={cn("rounded-lg border border-ui-line-strong px-2 py-0.5 text-xs text-ui-ink-soft no-underline hover:bg-ui-sunken", FOCUS)}>
                            <bdi>{p.name ?? "—"}</bdi>
                          </Link>
                        ) : (
                          <span key={p.key} className="rounded-lg border border-ui-line-strong px-2 py-0.5 text-xs text-ui-ink-soft"><bdi>{p.name ?? "—"}</bdi></span>
                        ))}
                        {more > 0 && <span className="px-1 py-0.5 text-xs text-ui-ink-muted">+{fmt(more)}</span>}
                      </div>
                    )}
                  </div>
                  <Link to={r.to} className={btnClass("tint", "sm")} aria-label={`${r.cta}: ${r.title}`}>
                    {r.cta} <ChevronLeft size={14} aria-hidden="true" className="ltr:rotate-180" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {clear.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-5 py-3.5 text-[13px] text-ui-ink-muted">
            <CheckCircle2 size={15} aria-hidden="true" className="text-ui-good" />
            {clear.map((r) => <Chip key={r.key}>{r.title}</Chip>)}
            <span>{t("overview.allClearShort")}</span>
          </div>
        )}
      </div>
    </Card>
  );
}

/* ── 14-day trend: active students per completed day, in the redesign tokens ──── */
function TrendBlock({ trend, canOpenReports }: { trend: NonNullable<OverviewData["trend"]>; canOpenReports: boolean }) {
  const total = trend.reduce((s, d) => s + (d.active_students || 0), 0);
  const max = Math.max(1, ...trend.map((d) => d.active_students || 0));
  const label = t("overview.activeStudents14");
  return (
    <Card className="overflow-hidden">
      <div data-block="trend">
        <CardTitle actions={canOpenReports ? <Link to="/reports" className={btnClass("quiet", "sm")}>{t("overview.fullReports")}</Link> : undefined}>
          {label}
        </CardTitle>
        <div className="px-5 pb-4 pt-5">
          {!total ? (
            <Muted className="py-10 text-center">{t("analytics.noData")}</Muted>
          ) : (
            <>
              <div role="img" aria-label={t("analytics.trendAria", { label, total: fmt(total) })} className="flex h-44 items-end gap-1.5">
                {trend.map((d) => (
                  <div key={d.date} title={`${shortDate(d.date)}: ${fmt(d.active_students)}`} className="flex h-full min-w-0 flex-1 flex-col justify-end">
                    <div className="rounded-t-md bg-ui-primary opacity-85"
                      style={{ height: `${Math.max(2, Math.round(((d.active_students || 0) / max) * 100))}%` }} />
                  </div>
                ))}
              </div>
              <div aria-hidden="true" className="mt-2 flex justify-between text-[11px] text-ui-ink-muted">
                <span>{shortDate(trend[0].date)}</span>
                <span>{shortDate(trend[trend.length - 1].date)}</span>
              </div>
            </>
          )}
          <p className="m-0 mt-3 text-xs text-ui-ink-muted">{t("overview.trendHint")}</p>
        </div>
      </div>
    </Card>
  );
}

/* ── Activity feed: the same grouping and links as the current page ────── */
const FEED: Record<string, { icon: ElementType; tone: Tone }> = {
  exam_submitted: { icon: FileText, tone: "primary" },
  registered: { icon: UserPlus, tone: "good" },
  order_pending: { icon: Receipt, tone: "warn" },
  order_paid: { icon: Wallet, tone: "good" },
  order_cancelled: { icon: Receipt, tone: "neutral" },
  download_tool_detected: { icon: Download, tone: "bad" },
  screenshot_attempt: { icon: ShieldAlert, tone: "bad" },
  adblock_detected: { icon: ShieldAlert, tone: "warn" },
};

function FeedBlock({ items, profileLinks, canOpenBehavior }: { items: OverviewData["feed"]; profileLinks: boolean; canOpenBehavior: boolean }) {
  const rows = groupFeed(items).slice(0, 10);
  return (
    <Card className="overflow-hidden">
      <div data-block="feed">
        <CardTitle actions={canOpenBehavior ? <Link to="/behavior" className={cn("text-[13px] font-semibold text-ui-primary-ink no-underline", FOCUS)}>{t("overview.viewAll")}</Link> : undefined}>
          {t("overview.recentActivity")}
        </CardTitle>
        {!rows.length ? (
          <Muted className="px-5 py-5">{t("overview.noActivity")}</Muted>
        ) : (
          <ol className="m-0 list-none px-0 py-1">
            {rows.map((f, i) => {
              const meta = FEED[f.type] ?? { icon: Activity, tone: "neutral" as Tone };
              const who = f.name ?? `#${f.user_id}`;
              return (
                <li key={`${f.type}-${f.at}-${i}`} className="grid grid-cols-[32px_minmax(0,1fr)_auto] items-start gap-3 px-5 py-2.5">
                  <IconBox icon={meta.icon} tone={meta.tone} size="sm" />
                  <div className="min-w-0 text-[13px] leading-relaxed">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {profileLinks
                        ? <Link to={`/students/${f.user_id}/profile`} className={cn("font-semibold text-ui-ink no-underline hover:underline", FOCUS)}><bdi>{who}</bdi></Link>
                        : <strong className="text-ui-ink"><bdi>{who}</bdi></strong>}
                      {f.repeat > 1 && <Chip tone="bad">×{f.repeat}</Chip>}
                    </div>
                    <div className="text-ui-ink-muted">
                      {t(`overview.feedAction_${f.type}`, { amount: f.amount !== undefined ? fmt(f.amount) : "", defaultValue: f.type })}
                      {f.title && <>{" "}<bdi className="text-ui-ink-soft">{f.title}</bdi></>}
                      {f.pct !== undefined && <>{" · "}<span className="tabular-nums text-ui-ink-soft">{Math.round(f.pct)}%</span></>}
                      {f.type === "exam_submitted" && f.pending && <span className="ms-1.5 inline-block"><Chip tone="warn">{t("overview.needsGrading")}</Chip></span>}
                    </div>
                  </div>
                  <time dateTime={f.at} title={new Date(f.at).toLocaleString(uiLocale())} className="whitespace-nowrap text-xs text-ui-ink-muted">{relTime(f.at)}</time>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </Card>
  );
}

function Section({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-5">{children}</div>;
}

/* ── Page ─────────────────────────────────────────────────────────────── */
export function StaffHomeV2() {
  const { data, isLoading, isError } = useGetOverviewQuery(undefined, { pollingInterval: 120_000 });
  const { canArea, me } = usePermissions();
  const { theme, toggleTheme } = useStaffTheme();
  const name = (me?.full_name || "").trim();
  const hour = new Date().getHours();
  const greeting = hour < 12 ? t("overview.goodMorning") : hour < 18 ? t("overview.goodAfternoon") : t("overview.goodEvening");
  const dateLine = new Date().toLocaleDateString(uiLocale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const profileLinks = canArea("studentProfile");
  const a = data?.attention ?? {};
  const toProfile = (id: number) => (profileLinks ? `/students/${id}/profile` : undefined);

  // The current page's rows and links, in its order (grading → approvals → follow-up → violations); the
  // orders row moved into SalesBlock with the other order figures.
  const rows: ActionRow[] = [];
  if (a.pending_grading) rows.push({
    key: "grading", icon: ClipboardCheck, tone: "warn", title: t("overview.examsToGrade"), count: a.pending_grading.count,
    context: a.pending_grading.oldest_days ? t("overview.oldestWaiting", { count: a.pending_grading.oldest_days }) : undefined,
    people: a.pending_grading.items.map((x) => ({ key: x.attempt_id, name: x.name, to: `/exams/review/${x.user_id}?attempt=${x.attempt_id}` })),
    to: "/exams/review", cta: t("overview.startGrading"),
  });
  if (a.pending_students) rows.push({
    key: "approvals", icon: GraduationCap, tone: "primary", title: t("overview.pendingApprovals"), count: a.pending_students.count,
    people: a.pending_students.items.map((x) => ({ key: x.user_id, name: x.name, to: toProfile(x.user_id) })),
    to: "/students", cta: t("overview.review"),
  });
  if (a.at_risk) rows.push({
    key: "risk", icon: AlertTriangle, tone: "bad", title: t("overview.studentsAtRisk"), count: a.at_risk.count,
    context: t("overview.atRiskContext"),
    people: a.at_risk.items.map((x) => ({ key: x.user_id, name: x.name, to: toProfile(x.user_id) })),
    to: "/reports", cta: t("overview.followUp"),
  });
  if (a.violations) rows.push({
    key: "violations", icon: ShieldAlert, tone: "bad", title: t("overview.violations7d"), count: a.violations.count,
    context: a.violations.download_attempts ? t("overview.downloadAttempts", { count: a.violations.download_attempts, students: a.violations.students }) : undefined,
    to: "/behavior", cta: t("overview.inspect"),
  });

  const shortcuts = [
    canArea("courses") && { to: "/courses", icon: BookOpen, label: t("sidebar.courses") },
    canArea("students") && { to: "/students", icon: GraduationCap, label: t("sidebar.students") },
    canArea("exams") && { to: "/exams", icon: ClipboardCheck, label: t("sidebar.examsQuizzes") },
    canArea("reports") && { to: "/reports", icon: Activity, label: t("sidebar.reports") },
  ].filter(Boolean) as { to: string; icon: ElementType; label: string }[];

  return (
    <StaffSurface className="flex flex-1 flex-col">
      <div data-staff-ui="v2" data-screen="staff-home-v2" className="flex flex-1 flex-col gap-6 px-7 py-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="m-0 text-[13px] text-ui-ink-muted">{dateLine}</p>
            <h1 className="m-0 mt-1 font-ui-display text-[26px] font-bold text-ui-ink">
              {greeting}{name ? <>{currentLanguage() === "ar" ? "، " : ", "}<bdi>{name}</bdi></> : null}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {shortcuts.length > 0 && (
              <nav aria-label={t("overview.shortcuts")} className="flex flex-wrap gap-2">
                {shortcuts.map((s) => (
                  <Link key={s.to} to={s.to} className={btnClass("quiet", "sm")}>
                    <s.icon size={15} aria-hidden="true" /> {s.label}
                  </Link>
                ))}
              </nav>
            )}
            <Btn size="icon" onClick={toggleTheme} aria-label={theme === "dark" ? t("staffHomeV2.lightMode") : t("staffHomeV2.darkMode")}>
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </Btn>
          </div>
        </header>

        {isError && <Alert message={t("overview.loadError")} />}
        {isLoading && <Muted>{t("overview.loading")}</Muted>}

        {data && <TodayNumbers today={data.today} />}

        {data && (
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
            <Section>
              {rows.length > 0 && <NeedsAction rows={rows} />}
              {data.trend && <TrendBlock trend={data.trend} canOpenReports={canArea("reports")} />}
            </Section>
            <Section>
              <SalesBlock today={data.today} pending={a.pending_orders} />
              <FeedBlock items={data.feed} profileLinks={profileLinks} canOpenBehavior={canArea("behavior")} />
            </Section>
          </div>
        )}
      </div>
    </StaffSurface>
  );
}
