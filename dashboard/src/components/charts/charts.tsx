/**
 * Chart building blocks for the Reports page (Recharts + plain SVG/HTML).
 * Palette validated on the dashboard's navy surface (#0F1E34) with the dataviz validator:
 * categorical dark steps (blue, orange, aqua, yellow, magenta, violet) — all checks pass.
 * Rules: one series per trend chart (no dual axes), values in text tokens, colour never alone.
 */
import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { t, uiLocale } from "@/i18n";
import { AXIS, GRID, SEQ, SERIES, fmt, shortDate, tooltipProps } from "./chartTheme";

/* ── Card ─────────────────────────────────────────────────────────────── */
export function ChartCard({ title, hint, children, actions, minHeight }: {
  title: string; hint?: string; children: ReactNode; actions?: ReactNode; minHeight?: number;
}) {
  return (
    <section className="ce-card" style={{ padding: 18, minHeight }}>
      <header style={{ display: "flex", alignItems: "flex-start", gap: 8, marginBottom: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3 style={{ fontSize: 13, fontWeight: 600, color: "var(--text-100)" }}>{title}</h3>
          {hint && <p style={{ fontSize: 11, color: "var(--text-500)", marginTop: 3, lineHeight: 1.5 }}>{hint}</p>}
        </div>
        {actions}
      </header>
      {children}
    </section>
  );
}

export function EmptyChart({ children }: { children?: ReactNode }) {
  return (
    <div style={{ height: 160, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: "var(--text-500)", textAlign: "center" }}>
      {children ?? t("analytics.noData")}
    </div>
  );
}

/* ── KPI tile with period-over-period change ──────────────────────────── */
export function KpiTile({ label, value, change, suffix = "", invert = false, hint }: {
  label: string; value: number | null | undefined; change?: number | null; suffix?: string;
  /** true when going UP is bad (violations, pending) */
  invert?: boolean; hint?: string;
}) {
  const good = change === null || change === undefined || change === 0 ? null : (change > 0) !== invert;
  const Icon = !change ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
  const color = good === null ? "var(--text-500)" : good ? "#34D399" : "#FCA5A5";
  return (
    <div className="ce-card" style={{ padding: "14px 16px" }} title={hint}>
      <div style={{ fontSize: 11, color: "var(--text-500)", textTransform: "uppercase", letterSpacing: 0.6 }}>{label}</div>
      <div style={{ fontFamily: "'Marion', Georgia, serif", fontSize: 26, fontWeight: 700, color: "var(--text-100)", marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
        {value === null || value === undefined ? "—" : `${fmt(value, 1)}${suffix}`}
      </div>
      {change !== undefined && (
        <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color, marginTop: 4 }}>
          <Icon size={13} aria-hidden />
          <span>{change === null ? t("analytics.noComparison") : t("analytics.vsPrevious", { pct: `${change > 0 ? "+" : ""}${fmt(change, 1)}` })}</span>
        </div>
      )}
    </div>
  );
}

/* ── Single-series daily trend ────────────────────────────────────────── */
export function TrendChart<T extends { date: string }>({ data, dataKey, label, color = SERIES[0], height = 170, unit = "" }: {
  data: T[]; dataKey: keyof T & string; label: string; color?: string; height?: number; unit?: string;
}) {
  const total = data.reduce((s, d) => s + (Number(d[dataKey]) || 0), 0);
  if (!total) return <EmptyChart />;
  const id = `grad-${dataKey}`;
  return (
    <div role="img" aria-label={t("analytics.trendAria", { label, total: fmt(total) })} style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <AreaChart data={data as Record<string, unknown>[]} margin={{ top: 6, right: 8, bottom: 0, left: -18 }}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fill: AXIS, fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
          <YAxis allowDecimals={false} tick={{ fill: AXIS, fontSize: 10 }} axisLine={false} tickLine={false} />
          <Tooltip {...tooltipProps} labelFormatter={(v) => shortDate(String(v))}
            formatter={(v) => [`${fmt(Number(v))}${unit}`, label]} />
          <Area type="monotone" dataKey={dataKey as string} stroke={color} strokeWidth={2} fill={`url(#${id})`}
            activeDot={{ r: 4, stroke: "#0F1E34", strokeWidth: 2 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ── Vertical bars (histogram / funnel) ───────────────────────────────── */
export function Bars<T extends object>({ data, x, y, label, height = 200, unit = "", color = SERIES[0], refLine, xFormatter, tooltipTitle }: {
  data: T[]; x: keyof T & string; y: keyof T & string; label: string; height?: number; unit?: string; color?: string;
  refLine?: { x: string | number; label: string }; xFormatter?: (v: string) => string; tooltipTitle?: (row: T) => string;
}) {
  if (!data.some((d) => Number(d[y]) > 0)) return <EmptyChart />;
  return (
    <div role="img" aria-label={label} style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <BarChart data={data as Record<string, unknown>[]} margin={{ top: 6, right: 8, bottom: 0, left: -18 }} barCategoryGap="18%">
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey={x as string} tick={{ fill: AXIS, fontSize: 10 }} axisLine={false} tickLine={false}
            tickFormatter={xFormatter} interval="preserveStartEnd" minTickGap={8} />
          <YAxis allowDecimals={false} tick={{ fill: AXIS, fontSize: 10 }} axisLine={false} tickLine={false} />
          <Tooltip {...tooltipProps}
            labelFormatter={(v, payload) => {
              const row = payload?.[0]?.payload as T | undefined;
              return row && tooltipTitle ? tooltipTitle(row) : String(v);
            }}
            formatter={(v) => [`${fmt(Number(v), 1)}${unit}`, label]} />
          {refLine && <ReferenceLine x={refLine.x} stroke="#E4A832" strokeDasharray="4 3"
            label={{ value: refLine.label, fill: "#E4A832", fontSize: 10, position: "top" }} />}
          <Bar dataKey={y as string} fill={color} radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ── Stacked daily bars (categorical, legend always shown) ────────────── */
export function StackedDaily({ data, keys, labels, height = 200 }: {
  data: ({ date: string } & Record<string, number | string>)[]; keys: string[]; labels: Record<string, string>; height?: number;
}) {
  const any = data.some((d) => keys.some((k) => Number(d[k]) > 0));
  if (!any) return <EmptyChart>{t("analytics.noViolations")}</EmptyChart>;
  return (
    <>
      <Legend items={keys.map((k, i) => ({ label: labels[k] ?? k, color: SERIES[i % SERIES.length] }))} />
      <div role="img" aria-label={t("analytics.violationsPerDay")} style={{ width: "100%", height }}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: -18 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="date" tickFormatter={shortDate} tick={{ fill: AXIS, fontSize: 10 }} axisLine={false} tickLine={false} minTickGap={24} />
            <YAxis allowDecimals={false} tick={{ fill: AXIS, fontSize: 10 }} axisLine={false} tickLine={false} />
            <Tooltip {...tooltipProps} labelFormatter={(v) => shortDate(String(v))}
              formatter={(v, name) => [fmt(Number(v)), labels[String(name)] ?? String(name)]} />
            {keys.map((k, i) => (
              <Bar key={k} dataKey={k} stackId="v" fill={SERIES[i % SERIES.length]} stroke="#0F1E34" strokeWidth={1}
                maxBarSize={28} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", listStyle: "none", padding: 0, margin: "0 0 10px" }}>
      {items.map((it) => (
        <li key={it.label} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--text-300)" }}>
          <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: it.color }} />{it.label}
        </li>
      ))}
    </ul>
  );
}

/* ── Horizontal value bars with the number always printed ─────────────── */
export function BarList({ rows, max = 100, unit = "%", empty }: {
  rows: { key: string | number; label: string; value: number | null; sub?: string; href?: string }[];
  max?: number; unit?: string; empty?: string;
}) {
  if (!rows.length) return <EmptyChart>{empty}</EmptyChart>;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {rows.map((r) => (
        <div key={r.key} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.4fr) minmax(80px, 1fr) 56px", gap: 12, alignItems: "center" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12, color: "var(--text-100)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.label}><bdi>{r.label}</bdi></div>
            {r.sub && <div style={{ fontSize: 10, color: "var(--text-500)" }}>{r.sub}</div>}
          </div>
          <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={r.value ?? 0} aria-label={r.label}>
            <span style={{ width: `${Math.max(0, Math.min(100, ((r.value ?? 0) / max) * 100))}%`, background: SERIES[0] }} />
          </div>
          <span style={{ fontSize: 12, color: "var(--text-100)", textAlign: "end", fontVariantNumeric: "tabular-nums" }}>
            {r.value === null ? "—" : `${fmt(r.value, 1)}${unit}`}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ── Weekday × hour heatmap (sequential blue) ─────────────────────────── */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7]; // ISO: Monday = 1

export function Heatmap({ cells }: { cells: { weekday: number; hour: number; count: number }[] }) {
  const grid = new Map(cells.map((c) => [`${c.weekday}-${c.hour}`, c.count]));
  const max = Math.max(0, ...cells.map((c) => c.count));
  if (!max) return <EmptyChart />;
  const dayName = (wd: number) => new Date(2024, 0, wd).toLocaleDateString(uiLocale(), { weekday: "short" }); // 2024-01-01 is a Monday
  const step = (n: number) => (n === 0 ? 0 : Math.min(SEQ.length - 1, 1 + Math.floor((n / max) * (SEQ.length - 1))));
  return (
    <div style={{ overflowX: "auto" }}>
      <div role="grid" aria-label={t("analytics.heatmapAria")} style={{ display: "grid", gridTemplateColumns: "44px repeat(24, minmax(14px, 1fr))", gap: 3, minWidth: 520 }}>
        <div />
        {Array.from({ length: 24 }, (_, h) => (
          <div key={h} style={{ fontSize: 9, color: AXIS, textAlign: "center" }}>{h % 3 === 0 ? h : ""}</div>
        ))}
        {WEEKDAYS.map((wd) => (
          <div key={wd} role="row" style={{ display: "contents" }}>
            <div style={{ fontSize: 10, color: AXIS, alignSelf: "center" }}>{dayName(wd)}</div>
            {Array.from({ length: 24 }, (_, h) => {
              const n = grid.get(`${wd}-${h}`) ?? 0;
              return (
                <div key={h} role="gridcell" title={t("analytics.heatCell", { day: dayName(wd), hour: `${String(h).padStart(2, "0")}:00`, count: n })}
                  style={{ height: 18, borderRadius: 3, background: SEQ[step(n)] }} />
              );
            })}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 10, fontSize: 10, color: AXIS }}>
        {t("analytics.less")}
        {SEQ.map((c) => <span key={c} aria-hidden style={{ width: 14, height: 10, borderRadius: 2, background: c }} />)}
        {t("analytics.more")}
      </div>
    </div>
  );
}
