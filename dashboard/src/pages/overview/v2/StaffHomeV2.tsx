/**
 * The redesigned staff home (docs/design/redesign.md §3.2, plan PR 18), shown for staff_ui_v2 = 'v2' only
 * (OverviewPage picks it). Light by default, dark by the staff member's choice (StaffSurface).
 *
 * Presentation only: the same overview call as the current page (same polling), the same area checks for its
 * links, and nothing the endpoint does not return. Every block shows only when its key is in the answer, and
 * the server includes a key only for a role that may see it (backend/dashboard_api/overview_views.py), exactly as
 * on the current page. With the newer overview (design fix plan PR 13: kpis, lecture_views, completion) the page
 * shows the StaffHome board's KPI tiles with their change and 14-day sparkline, the lecture views per day and the
 * completion per course; with an older answer it shows today's numbers and the active-students trend as before.
 * Digits are Latin on this page (owner's decision, 2026-12-07), in Arabic too.
 *
 * Order figures (the month's paid total, paid orders, orders to activate) live in SalesBlock, which leads with
 * the total (owner's demo feedback C); with the newer overview the KPI row shows the revenue and paid orders too,
 * with the change and sparkline. Every money figure carries the client's currency (lib/money.ts). All come from the
 * server's single order-permission check (overview_views.py `see_orders`), which the online-sales module gates
 * (docs/design/all-modules-behind-flags.md §3.1).
 */
import type { ElementType, ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Activity, AlertTriangle, BookOpen, CheckCircle2, ChevronLeft, ClipboardCheck, Download, FileText, GraduationCap, Moon,
  ArrowDown, ArrowUp, PlayCircle, Plus, Receipt, ShieldAlert, Sun, UserPlus, Users, Wallet, Wifi,
} from "lucide-react";
import { StaffSurface } from "@/components/StaffSurface";
import { currentLanguage, t } from "@/i18n";
import { usePermissions } from "@/lib/permissions";
import { currencyLabel, formatAmount, formatMoney, latinLocale } from "@/lib/money";
import { useStaffTheme } from "@/lib/uiVersion";
import { cn } from "@/lib/utils";
import { useGetOverviewQuery, type Kpi, type OverviewData } from "@/services/reportsApi";
import { btnClass, FOCUS } from "@/components/kit/styles";
import { Alert, Btn, Card, CardTitle, Chip, Muted } from "@/components/kit/ui";
import { groupFeed, relTime } from "../feed";
import { HeaderSearch } from "./HeaderSearch";
import { WriteAction } from "@/components/WriteAction";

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

/* Latin digits on the staff home (owner's decision): the UI language's formats with the Latin numbering system. */
const LATN = latinLocale;
function num(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined) return "—";
  return n.toLocaleString(LATN(), { maximumFractionDigits: digits });
}
/* Money in the client's currency, in formatMoney's order (lib/money.ts): the amount first in Arabic, the currency
   first in English; the big figures set the currency smaller. */
function Money({ value }: { value: number }) {
  const amount = <span>{formatAmount(value)}</span>;
  const currency = <span className="text-[0.6em] font-semibold text-ui-ink-muted">{currencyLabel()}</span>;
  return <span data-money>{currentLanguage() === "ar" ? <>{amount} {currency}</> : <>{currency} {amount}</>}</span>;
}
function day(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(LATN(), { day: "numeric", month: "short" });
}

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
            <p className={cn("m-0 mt-1 text-[26px] leading-none", NUM)}>{num(x.value)}</p>
          </div>
        </div>
      ))}
    </section>
  );
}

/* ── KPI tiles (board): this period, change vs the one before, 14-day sparkline ─────────── */
function Sparkline({ series, tone }: { series: number[]; tone: "primary" | "accent" | "bad" }) {
  const max = Math.max(...series, 1);
  const pts = series.map((v, i) => `${(i / Math.max(series.length - 1, 1)) * 100},${28 - (v / max) * 24}`).join(" ");
  const stroke = { primary: "var(--ui-primary-ink)", accent: "var(--ui-accent-ink)", bad: "var(--ui-bad)" }[tone];
  return (
    <svg aria-hidden="true" viewBox="0 0 100 30" preserveAspectRatio="none" className="mt-3 h-8 w-full">
      <polyline points={pts} fill="none" stroke={stroke} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function Change({ kpi, versus }: { kpi: Kpi; versus: string }) {
  if (!kpi.previous) {
    return kpi.value ? <p className="m-0 mt-1.5 text-xs font-semibold text-ui-good">{t("staffHomeV2.newVsNone")}</p> : null;
  }
  const pct = Math.round(((kpi.value - kpi.previous) / kpi.previous) * 100);
  if (pct === 0) return <p className="m-0 mt-1.5 text-xs text-ui-ink-muted">{t("staffHomeV2.noChange")}</p>;
  const up = pct > 0;
  return (
    <p data-change={up ? "up" : "down"} className={cn("m-0 mt-1.5 flex items-center gap-1 text-xs font-semibold", up ? "text-ui-good" : "text-ui-bad")}>
      {up ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />}
      <span className="tabular-nums" dir="ltr">{num(Math.abs(pct))}%</span>
      <span className="font-normal text-ui-ink-muted">{versus}</span>
    </p>
  );
}

function KpiTiles({ kpis }: { kpis: NonNullable<OverviewData["kpis"]> }) {
  const tiles = [
    { key: "active_students" as const, label: t("staffHomeV2.kpiActive"), versus: t("staffHomeV2.vsPrevWeek"), tone: "primary" as const },
    { key: "new_students" as const, label: t("staffHomeV2.kpiNew"), versus: t("staffHomeV2.vsPrevWeek"), tone: "accent" as const },
    { key: "paid_orders_month" as const, label: t("staffHomeV2.kpiOrders"), versus: t("staffHomeV2.vsPrevMonth"), tone: "primary" as const },
    { key: "revenue_month" as const, label: t("staffHomeV2.kpiRevenue"), versus: t("staffHomeV2.vsPrevMonth"), tone: "bad" as const, money: true },
  ].filter((x) => kpis[x.key]);
  if (!tiles.length) return null;
  return (
    <section aria-label={t("staffHomeV2.todayNumbers")} data-block="kpis" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {tiles.map((x) => {
        const k = kpis[x.key]!;
        const down = k.previous > 0 && k.value < k.previous;
        const fmt = x.money ? formatMoney : (n: number) => num(n);
        return (
          <div key={x.key} data-tile={x.key} className="rounded-2xl border border-ui-line bg-ui-card px-5 py-4">
            <p className="m-0 text-[13px] text-ui-ink-muted">{x.label}</p>
            <p className={cn("m-0 mt-2 text-[28px] leading-none", NUM)}>{x.money ? <Money value={k.value} /> : num(k.value)}</p>
            <Change kpi={k} versus={x.versus} />
            <Sparkline series={k.series} tone={down ? "bad" : x.tone === "bad" ? "primary" : x.tone} />
            <span className="sr-only">{t("staffHomeV2.sparkAria", { first: fmt(k.series[0]), last: fmt(k.series[k.series.length - 1]) })}</span>
          </div>
        );
      })}
    </section>
  );
}

/* ── Lecture views per day (board): the last 14 days, today the last (accent) bar ─────────── */
function LectureViewsBlock({ days }: { days: NonNullable<OverviewData["lecture_views"]> }) {
  const max = Math.max(...days.map((d) => d.views), 1);
  const total = days.reduce((n, d) => n + d.views, 0);
  const label = t("staffHomeV2.lectureViews");
  return (
    <Card className="overflow-hidden">
      <div data-block="lecture-views">
        <CardTitle actions={<span className="rounded-lg border border-ui-line px-2.5 py-1 text-xs text-ui-ink-muted">{t("staffHomeV2.last14")}</span>}>
          {label}
        </CardTitle>
        <div className="px-5 pb-4 pt-5">
          {!total ? (
            <Muted className="py-10 text-center">{t("analytics.noData")}</Muted>
          ) : (
            <>
              {/* time runs left to right as on the board and in the sparklines, in Arabic too */}
              <div role="img" dir="ltr" aria-label={t("analytics.trendAria", { label, total: num(total) })} className="flex h-44 items-end gap-1.5">
                {days.map((d, i) => (
                  <div key={d.date} title={`${day(d.date)}: ${num(d.views)}`} className="flex h-full min-w-0 flex-1 flex-col justify-end">
                    <div className={cn("rounded-t-md", i === days.length - 1 ? "bg-ui-accent" : "bg-ui-primary-ink")}
                      style={{ height: `${Math.max(2, Math.round((d.views / max) * 100))}%` }} />
                  </div>
                ))}
              </div>
              <div aria-hidden="true" dir="ltr" className="mt-2 flex justify-between text-[11px] text-ui-ink-muted">
                <span>{day(days[0].date)}</span>
                <span>{day(days[days.length - 1].date)}</span>
              </div>
            </>
          )}
          <p className="m-0 mt-3 text-xs text-ui-ink-muted">{t("staffHomeV2.lectureViewsHint")}</p>
        </div>
      </div>
    </Card>
  );
}

/* ── Course completion (board) ─────────────────────────────────────────── */
function CompletionBlock({ rows }: { rows: NonNullable<OverviewData["completion"]> }) {
  if (!rows.length) return null;
  return (
    <Card className="overflow-hidden">
      <div data-block="completion">
        <CardTitle>{t("staffHomeV2.completion")}</CardTitle>
        <ul className="m-0 flex list-none flex-col gap-4 px-5 py-4">
          {rows.map((r) => (
            <li key={r.course_id} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <bdi className="min-w-0 truncate font-semibold text-ui-ink">{r.title}</bdi>
                <span className={cn("flex-none", NUM)} dir="ltr">{num(r.completion_pct)}%</span>
              </div>
              <div role="progressbar" aria-label={r.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(r.completion_pct)}
                className="h-2 overflow-hidden rounded-full bg-ui-sunken">
                <div className={cn("h-full rounded-full", r.completion_pct < 30 ? "bg-ui-accent" : "bg-ui-primary-ink")} style={{ width: `${Math.min(100, r.completion_pct)}%` }} />
              </div>
              <span className="text-xs text-ui-ink-muted">{t("staffHomeV2.studentsCount", { count: r.students })}</span>
            </li>
          ))}
        </ul>
        <p className="m-0 px-5 pb-4 text-xs text-ui-ink-muted">{t("staffHomeV2.completionHint")}</p>
      </div>
    </Card>
  );
}

/* ── Sales this month (owner's demo feedback C): the month's paid total first, then the paid orders, then the
   orders waiting for activation. The total is the server's `today.revenue_month` — the same number as the revenue
   KPI (paid orders, paid this Cairo month). The whole block comes only with the order keys, which the server sends
   only while online sales is on and the role may see orders. ─────── */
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
            <div data-sales="total" className="flex items-center gap-3.5">
              <IconBox icon={Wallet} tone="good" />
              <div className="min-w-0">
                <p className="m-0 text-[13px] text-ui-ink-muted">{t("staffHomeV2.salesTotal")}</p>
                <p className={cn("m-0 mt-1 text-[26px] leading-none", NUM)}><Money value={revenue} /></p>
              </div>
            </div>
          )}
          {paid !== undefined && (
            <p data-sales="orders" className="m-0 text-[13px] text-ui-ink-soft">{t("overview.paidOrdersMonth", { count: paid })}</p>
          )}
          {pending && (
            <div data-sales="pending" className="flex flex-wrap items-center gap-3 rounded-xl bg-ui-sunken px-4 py-3">
              <IconBox icon={Receipt} tone={pending.count ? "warn" : "neutral"} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="m-0 text-sm font-semibold text-ui-ink">{t("overview.ordersToActivate")}</p>
                {pending.count > 0 && (
                  <p className="m-0 mt-0.5 text-xs text-ui-ink-muted">
                    {[pending.with_proof ? t("overview.proofsWaiting", { count: pending.with_proof }) : null,
                      t("staffHomeV2.ordersAmount", { amount: formatMoney(pending.amount) })].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              <span className={cn("text-xl", NUM)}>{num(pending.count)}</span>
              {pending.count > 0 && (
                <WriteAction><Link to="/orders" className={btnClass("tint", "sm")} aria-label={`${t("overview.activate")}: ${t("overview.ordersToActivate")}`}>
                  {t("overview.activate")}
                </Link></WriteAction>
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
  /** the CTA starts a write (grading, approvals, order activation): disabled while paused (WriteAction) */
  write?: boolean;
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
                      <span className={cn("me-1.5", NUM)}>{num(r.count)}</span>{r.title}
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
                        {more > 0 && <span className="px-1 py-0.5 text-xs text-ui-ink-muted">+{num(more)}</span>}
                      </div>
                    )}
                  </div>
                  <WriteAction when={!!r.write}><Link to={r.to} className={btnClass("tint", "sm")} aria-label={`${r.cta}: ${r.title}`}>
                    {r.cta} <ChevronLeft size={14} aria-hidden="true" className="ltr:rotate-180" />
                  </Link></WriteAction>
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
              <div role="img" aria-label={t("analytics.trendAria", { label, total: num(total) })} className="flex h-44 items-end gap-1.5">
                {trend.map((d) => (
                  <div key={d.date} title={`${day(d.date)}: ${num(d.active_students)}`} className="flex h-full min-w-0 flex-1 flex-col justify-end">
                    <div className="rounded-t-md bg-ui-primary-ink"
                      style={{ height: `${Math.max(2, Math.round(((d.active_students || 0) / max) * 100))}%` }} />
                  </div>
                ))}
              </div>
              <div aria-hidden="true" className="mt-2 flex justify-between text-[11px] text-ui-ink-muted">
                <span>{day(trend[0].date)}</span>
                <span>{day(trend[trend.length - 1].date)}</span>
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
              const who = f.user_erased ? t("ordersV2.deletedAccount") : f.name ?? `#${f.user_id}`;
              return (
                <li key={`${f.type}-${f.at}-${i}`} className="grid grid-cols-[32px_minmax(0,1fr)_auto] items-start gap-3 px-5 py-2.5">
                  <IconBox icon={meta.icon} tone={meta.tone} size="sm" />
                  <div className="min-w-0 text-[13px] leading-relaxed">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {profileLinks && !f.user_erased
                        ? <Link to={`/students/${f.user_id}/profile`} className={cn("font-semibold text-ui-ink no-underline hover:underline", FOCUS)}><bdi>{who}</bdi></Link>
                        : <strong className="text-ui-ink"><bdi>{who}</bdi></strong>}
                      {f.repeat > 1 && <Chip tone="bad">×{f.repeat}</Chip>}
                    </div>
                    <div className="text-ui-ink-muted">
                      {t(`overview.feedAction_${f.type}`, { amount: f.amount !== undefined ? formatMoney(f.amount) : "", defaultValue: f.type })}
                      {f.title && <>{" "}<bdi className="text-ui-ink-soft">{f.title}</bdi></>}
                      {f.pct !== undefined && <>{" · "}<span className="tabular-nums text-ui-ink-soft">{Math.round(f.pct)}%</span></>}
                      {f.type === "exam_submitted" && f.pending && <span className="ms-1.5 inline-block"><Chip tone="warn">{t("overview.needsGrading")}</Chip></span>}
                    </div>
                  </div>
                  <time dateTime={f.at} title={new Date(f.at).toLocaleString(LATN())} className="whitespace-nowrap text-xs text-ui-ink-muted">{relTime(f.at, LATN())}</time>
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
  const { data, isLoading, isError, fulfilledTimeStamp } = useGetOverviewQuery(undefined, { pollingInterval: 120_000 });
  const { canArea, me } = usePermissions();
  const { theme, toggleTheme } = useStaffTheme();
  const name = (me?.full_name || "").trim();
  const hour = new Date().getHours();
  const greeting = hour < 12 ? t("overview.goodMorning") : hour < 18 ? t("overview.goodAfternoon") : t("overview.goodEvening");
  const dateLine = new Date().toLocaleDateString(LATN(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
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
    to: "/exams/review", cta: t("overview.startGrading"), write: true,
  });
  if (a.pending_students) rows.push({
    key: "approvals", icon: GraduationCap, tone: "primary", title: t("overview.pendingApprovals"), count: a.pending_students.count,
    people: a.pending_students.items.map((x) => ({ key: x.user_id, name: x.name, to: toProfile(x.user_id) })),
    to: "/students", cta: t("overview.review"), write: true,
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
            <p className="m-0 text-[13px] text-ui-ink-muted">
              {dateLine}
              {fulfilledTimeStamp ? <span data-updated> · {t("staffHomeV2.updated", { when: relTime(new Date(fulfilledTimeStamp).toISOString(), LATN()) })}</span> : null}
            </p>
            <h1 className="m-0 mt-1 font-ui-display text-[26px] font-bold text-ui-ink">
              {greeting}{name ? <>{currentLanguage() === "ar" ? "، " : ", "}<bdi>{name}</bdi></> : null}
            </h1>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {/* the board's header search (§23a): the server decides which sections the viewer gets */}
            <HeaderSearch />
            {shortcuts.length > 0 && (
              <nav aria-label={t("overview.shortcuts")} className="flex flex-wrap gap-2">
                {shortcuts.map((s) => (
                  <Link key={s.to} to={s.to} className={btnClass("quiet", "sm")}>
                    <s.icon size={15} aria-hidden="true" /> {s.label}
                  </Link>
                ))}
              </nav>
            )}
            {canArea("courses") && (
              // the course list holds the create dialog (one place to create a course)
              <WriteAction><Link to="/courses" data-new-course className={btnClass("primary", "sm")}>
                <Plus size={15} aria-hidden="true" /> {t("staffHomeV2.newCourse")}
              </Link></WriteAction>
            )}
            <Btn size="icon" onClick={toggleTheme} aria-label={theme === "dark" ? t("staffHomeV2.lightMode") : t("staffHomeV2.darkMode")}>
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </Btn>
          </div>
        </header>

        {isError && <Alert message={t("overview.loadError")} />}
        {isLoading && <Muted>{t("overview.loading")}</Muted>}

        {data && (data.kpis ? <KpiTiles kpis={data.kpis} /> : <TodayNumbers today={data.today} />)}

        {data && (
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
            <Section>
              {rows.length > 0 && <NeedsAction rows={rows} />}
              {data.lecture_views
                ? <LectureViewsBlock days={data.lecture_views} />
                : data.trend && <TrendBlock trend={data.trend} canOpenReports={canArea("reports")} />}
              {data.completion && <CompletionBlock rows={data.completion} />}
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
