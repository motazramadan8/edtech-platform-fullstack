/**
 * The Reports chart blocks for the redesigned staff screens (staff_ui_v2). Same data, same empty rules and the
 * same number formatting as charts.tsx; only the look changes: every colour is a redesign token (styles/tokens.css),
 * so the charts follow the staff member's light or dark choice. Recharts draws SVG attributes, which cannot read CSS
 * variables, so the token values are read from the page (useTokenColors) and passed in. The values are the scoped
 * redesign variables (--ui-*, set on .staff-v2 by styles/tokens.css): the --color-ui-* aliases of index.css resolve
 * at :root, where those are not set, so they are empty inside a redesigned screen.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Card } from "@/components/kit/ui";
import { t, uiLocale } from "@/i18n";
import { useStaffTheme } from "@/lib/uiVersion";
import { cn } from "@/lib/utils";
import { fmtV2, shortDate } from "./chartTheme";

/** Chart colour name → the redesign variable it reads (styles/tokens.css). Chart marks read --ui-chart-*: the brand colours in light, the
 *  dark ink steps in dark (styles/staff-tokens.css), where the raw brand fill sinks into the card (1.56:1). */
const VARS = {
  primary: "--ui-chart-primary", accent: "--ui-chart-accent", good: "--ui-good", warn: "--ui-warn", bad: "--ui-bad",
  "ink-soft": "--ui-ink-soft", "ink-muted": "--ui-ink-muted", line: "--ui-line", card: "--ui-surface-card",
} as const;
type Token = keyof typeof VARS;
const TOKENS = Object.keys(VARS) as Token[];

/** The current token colours under `ref` (a node inside .staff-v2), read again when the theme changes. */
function useTokenColors() {
  const ref = useRef<HTMLDivElement>(null);
  const { theme } = useStaffTheme();
  const [colors, setColors] = useState<Record<Token, string>>(() => Object.fromEntries(TOKENS.map((k) => [k, "currentColor"])) as Record<Token, string>);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const css = getComputedStyle(ref.current);
    const next = Object.fromEntries(TOKENS.map((k) => [k, css.getPropertyValue(VARS[k]).trim() || "currentColor"])) as Record<Token, string>;
    setColors((prev) => (TOKENS.every((k) => prev[k] === next[k]) ? prev : next));
  }, [theme]);
  return { ref, colors };
}

/** Categorical series, in order (one colour per violation type, legend always shown). */
const SERIES_TOKENS: Token[] = ["primary", "accent", "good", "warn", "bad", "ink-soft"];
const SERIES_CLASS = ["bg-ui-chart-primary", "bg-ui-chart-accent", "bg-ui-good", "bg-ui-warn", "bg-ui-bad", "bg-ui-ink-soft"] as const;

const tooltipProps = {
  contentStyle: {
    background: "var(--ui-surface-card)", border: "1px solid var(--ui-line-strong)", borderRadius: 10, fontSize: 12,
    color: "var(--ui-ink)",
  },
  labelStyle: { color: "var(--ui-ink-muted)", marginBottom: 4 },
  itemStyle: { color: "var(--ui-ink)" },
};

/* ── Card ─────────────────────────────────────────────────────────────── */
export function ChartCardV2({ title, hint, children, actions, className }: {
  title: string; hint?: string; children: ReactNode; actions?: ReactNode; className?: string;
}) {
  return (
    <Card className={cn("p-5", className)}>
      <section aria-label={title}>
        <header className="mb-3 flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="m-0 text-[14px] font-semibold text-ui-ink">{title}</h3>
            {hint && <p className="m-0 mt-1 text-xs leading-relaxed text-ui-ink-muted">{hint}</p>}
          </div>
          {actions}
        </header>
        {children}
      </section>
    </Card>
  );
}

export function EmptyChartV2({ children }: { children?: ReactNode }) {
  return <div className="flex h-40 items-center justify-center text-center text-[13px] text-ui-ink-muted">{children ?? t("analytics.noData")}</div>;
}

/* ── KPI tile with period-over-period change ──────────────────────────── */
export function KpiTileV2({ label, value, change, suffix = "", invert = false, hint }: {
  label: string; value: number | null | undefined; change?: number | null; suffix?: string;
  /** true when going UP is bad (violations, pending) */
  invert?: boolean; hint?: string;
}) {
  const good = change === null || change === undefined || change === 0 ? null : (change > 0) !== invert;
  const Icon = !change ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <Card className="p-4">
      <div title={hint} data-kpi>
        <div className="text-xs text-ui-ink-muted">{label}</div>
        <div className="mt-1.5 font-ui-display text-2xl font-bold tabular-nums text-ui-ink">
          {value === null || value === undefined ? "—" : `${fmtV2(value, 1)}${suffix}`}
        </div>
        {change !== undefined && (
          <div className={cn("mt-1 flex items-center gap-1 text-xs", good === null ? "text-ui-ink-muted" : good ? "text-ui-good" : "text-ui-bad")}>
            <Icon size={13} aria-hidden="true" />
            <span>{change === null ? t("analytics.noComparison") : <><bdi dir="ltr">{`${change > 0 ? "+" : ""}${fmtV2(change, 1)}%`}</bdi> {t("analytics.vsPreviousLabel")}</>}</span>
          </div>
        )}
      </div>
    </Card>
  );
}

/* ── Single-series daily trend ────────────────────────────────────────── */
export function TrendChartV2<T extends { date: string }>({ data, dataKey, label, height = 170, unit = "" }: {
  data: T[]; dataKey: keyof T & string; label: string; height?: number; unit?: string;
}) {
  const { ref, colors: c } = useTokenColors();
  const total = data.reduce((s, d) => s + (Number(d[dataKey]) || 0), 0);
  const id = `grad-v2-${dataKey}`;
  return (
    <div ref={ref}>
    {!total ? <EmptyChartV2 /> : (
    <div role="img" aria-label={t("analytics.trendAria", { label, total: fmtV2(total) })} style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <AreaChart data={data as Record<string, unknown>[]} margin={{ top: 6, right: 8, bottom: 0, left: -18 }}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={c.primary} stopOpacity={0.3} />
              <stop offset="100%" stopColor={c.primary} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={c.line} vertical={false} />
          <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fill: c["ink-muted"], fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
          <YAxis allowDecimals={false} tick={{ fill: c["ink-muted"], fontSize: 10 }} axisLine={false} tickLine={false} />
          <Tooltip {...tooltipProps} cursor={{ stroke: c.line }} labelFormatter={(v) => shortDate(String(v))}
            formatter={(v) => [`${fmtV2(Number(v))}${unit}`, label]} />
          <Area type="monotone" dataKey={dataKey as string} stroke={c.primary} strokeWidth={2} fill={`url(#${id})`}
            activeDot={{ r: 4, stroke: c.card, strokeWidth: 2 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
    )}
    </div>
  );
}

/* ── Vertical bars (histogram / funnel) ───────────────────────────────── */
export function BarsV2<T extends object>({ data, x, y, label, height = 200, unit = "", refLine, xFormatter, tooltipTitle }: {
  data: T[]; x: keyof T & string; y: keyof T & string; label: string; height?: number; unit?: string;
  refLine?: { x: string | number; label: string }; xFormatter?: (v: string) => string; tooltipTitle?: (row: T) => string;
}) {
  const { ref, colors: c } = useTokenColors();
  return (
    <div ref={ref}>
    {!data.some((d) => Number(d[y]) > 0) ? <EmptyChartV2 /> : (
    <div role="img" aria-label={label} style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <BarChart data={data as Record<string, unknown>[]} margin={{ top: refLine ? 18 : 6, right: 8, bottom: 0, left: -18 }} barCategoryGap="18%">
          <CartesianGrid stroke={c.line} vertical={false} />
          <XAxis dataKey={x as string} tick={{ fill: c["ink-muted"], fontSize: 10 }} axisLine={false} tickLine={false}
            tickFormatter={xFormatter} interval="preserveStartEnd" minTickGap={8} />
          <YAxis allowDecimals={false} tick={{ fill: c["ink-muted"], fontSize: 10 }} axisLine={false} tickLine={false} />
          <Tooltip {...tooltipProps} cursor={{ fill: c.line, fillOpacity: 0.4 }}
            labelFormatter={(v, payload) => {
              const row = payload?.[0]?.payload as T | undefined;
              return row && tooltipTitle ? tooltipTitle(row) : String(v);
            }}
            formatter={(v) => [`${fmtV2(Number(v), 1)}${unit}`, label]} />
          {refLine && <ReferenceLine x={refLine.x} stroke={c.accent} strokeDasharray="4 3"
            label={{ value: refLine.label, fill: c["ink-soft"], fontSize: 10, position: "top" }} />}
          <Bar dataKey={y as string} fill={c.primary} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
    )}
    </div>
  );
}

/* ── Stacked daily bars (categorical, legend always shown) ────────────── */
export function StackedDailyV2({ data, keys, labels, height = 200 }: {
  data: ({ date: string } & Record<string, number | string>)[]; keys: string[]; labels: Record<string, string>; height?: number;
}) {
  const { ref, colors: c } = useTokenColors();
  const any = data.some((d) => keys.some((k) => Number(d[k]) > 0));
  const color = (i: number) => c[SERIES_TOKENS[i % SERIES_TOKENS.length]];
  return (
    <div ref={ref}>
      {!any ? <EmptyChartV2>{t("analytics.noViolations")}</EmptyChartV2> : <>
      <LegendV2 items={keys.map((k, i) => ({ label: labels[k] ?? k, index: i }))} />
      <div role="img" aria-label={t("analytics.violationsPerDay")} style={{ width: "100%", height }}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: -18 }}>
            <CartesianGrid stroke={c.line} vertical={false} />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fill: c["ink-muted"], fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
            <YAxis allowDecimals={false} tick={{ fill: c["ink-muted"], fontSize: 10 }} axisLine={false} tickLine={false} />
            <Tooltip {...tooltipProps} cursor={{ fill: c.line, fillOpacity: 0.4 }} labelFormatter={(v) => shortDate(String(v))}
              formatter={(v, name) => [fmtV2(Number(v)), labels[String(name)] ?? String(name)]} />
            {keys.map((k, i) => (
              <Bar key={k} dataKey={k} stackId="v" fill={color(i)} stroke={c.card} strokeWidth={1} maxBarSize={28} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      </>}
    </div>
  );
}

/** A series swatch: the categorical colour of series `index`. */
export function Swatch({ index, className }: { index: number; className?: string }) {
  return <span aria-hidden="true" className={cn("inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]", SERIES_CLASS[index % SERIES_CLASS.length], className)} />;
}

export function LegendV2({ items }: { items: { label: string; index: number }[] }) {
  return (
    <ul className="m-0 mb-2.5 flex list-none flex-wrap gap-x-3.5 gap-y-1.5 p-0">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5 text-xs text-ui-ink-soft"><Swatch index={it.index} />{it.label}</li>
      ))}
    </ul>
  );
}

/* ── Horizontal value bars with the number always printed ─────────────── */
export function BarListV2({ rows, max = 100, unit = "%", empty }: {
  rows: { key: string | number; label: string; value: number | null; sub?: string }[];
  max?: number; unit?: string; empty?: string;
}) {
  if (!rows.length) return <EmptyChartV2>{empty}</EmptyChartV2>;
  return (
    <div className="grid gap-2.5">
      {rows.map((r) => (
        <div key={r.key} className="grid grid-cols-[minmax(0,1.4fr)_minmax(80px,1fr)_56px] items-center gap-3">
          <div className="min-w-0">
            <div dir="auto" className="text-[13px] text-ui-ink [overflow-wrap:anywhere] max-xl:line-clamp-2 xl:truncate" title={r.label}><bdi>{r.label}</bdi></div>
            {r.sub && <div className="text-[11px] text-ui-ink-muted">{r.sub}</div>}
          </div>
          <div role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={r.value ?? 0} aria-label={r.label}
            className="h-2 overflow-hidden rounded-full bg-ui-sunken">
            <span className="block h-full rounded-full bg-ui-chart-primary"
              style={{ width: `${Math.max(0, Math.min(100, ((r.value ?? 0) / max) * 100))}%` }} />
          </div>
          <span className="text-end text-[13px] tabular-nums text-ui-ink">{r.value === null ? "—" : `${fmtV2(r.value, 1)}${unit}`}</span>
        </div>
      ))}
    </div>
  );
}

/* ── Weekday × hour heatmap (one sequential hue: the primary token) ───── */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7]; // ISO: Monday = 1
const STEPS = 7;
const shade = (step: number) => (step === 0 ? "var(--ui-surface-sunken)"
  : `color-mix(in srgb, var(--ui-chart-primary) ${Math.round(12 + (step / (STEPS - 1)) * 88)}%, var(--ui-surface-sunken))`);

export function HeatmapV2({ cells }: { cells: { weekday: number; hour: number; count: number }[] }) {
  const grid = new Map(cells.map((c) => [`${c.weekday}-${c.hour}`, c.count]));
  const max = Math.max(0, ...cells.map((c) => c.count));
  if (!max) return <EmptyChartV2 />;
  const dayName = (wd: number) => new Date(2024, 0, wd).toLocaleDateString(uiLocale(), { weekday: "short" }); // 2024-01-01 is a Monday
  const step = (n: number) => (n === 0 ? 0 : Math.min(STEPS - 1, 1 + Math.floor((n / max) * (STEPS - 1))));
  return (
    <div className="overflow-x-auto">
      <div role="grid" aria-label={t("analytics.heatmapAria")} className="grid min-w-[520px] gap-[3px]"
        style={{ gridTemplateColumns: "44px repeat(24, minmax(14px, 1fr))" }}>
        <div />
        {Array.from({ length: 24 }, (_, h) => (
          <div key={h} className="text-center text-[9px] text-ui-ink-muted">{h % 3 === 0 ? h : ""}</div>
        ))}
        {WEEKDAYS.map((wd) => (
          <div key={wd} role="row" className="contents">
            <div className="self-center text-[10px] text-ui-ink-muted">{dayName(wd)}</div>
            {Array.from({ length: 24 }, (_, h) => {
              const n = grid.get(`${wd}-${h}`) ?? 0;
              return (
                <div key={h} role="gridcell" title={t("analytics.heatCell", { day: dayName(wd), hour: `${String(h).padStart(2, "0")}:00`, count: n })}
                  className="h-[18px] rounded-[3px]" style={{ background: shade(step(n)) }} />
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-2.5 flex items-center gap-1.5 text-[10px] text-ui-ink-muted">
        {t("analytics.less")}
        {Array.from({ length: STEPS }, (_, i) => <span key={i} aria-hidden="true" className="h-2.5 w-3.5 rounded-sm" style={{ background: shade(i) }} />)}
        {t("analytics.more")}
      </div>
    </div>
  );
}

/** A percentage chip: good from 80, warn from 50, bad below (the current pctBadge thresholds). */
export function PctChip({ pct }: { pct: number | null | undefined }) {
  if (pct === null || pct === undefined) return <span className="text-ui-ink-muted">—</span>;
  const tone = pct >= 80 ? "bg-ui-good-bg text-ui-good" : pct >= 50 ? "bg-ui-warn-bg text-ui-warn" : "bg-ui-bad-bg text-ui-bad";
  return <span className={cn("inline-flex rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums", tone)}>{Math.round(pct)}%</span>;
}
