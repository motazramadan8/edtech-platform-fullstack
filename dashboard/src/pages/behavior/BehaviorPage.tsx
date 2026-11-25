import { useState } from "react";
import { Link } from "react-router-dom";
import { Activity, AlertTriangle, Clock, Search } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { useGetBehaviorEventsQuery, useGetBehaviorSessionsQuery } from "@/services/reportsApi";
import { formatDuration } from "@/lib/utils";
import { formatDate } from "@/lib/academic";
import { Pager } from "@/components/lib/Pagination";
import { usePage } from "@/lib/pagination";
import { usePermissions } from "@/lib/permissions";
import type { BehaviorEvent } from "@/types";
import { t } from "@/i18n";

/** Every event type the platform records (backend tracking.models.BehaviorEvent.EVENT_TYPES). */
const ALL_TYPES = [
  "page_view", "video_play", "video_pause", "video_seek", "video_complete", "quiz_start", "quiz_submit",
  "exam_start", "exam_submit", "session_start", "session_end", "idle_start", "idle_end", "tab_blur", "tab_focus",
  "download_tool_detected", "adblock_detected", "screenshot_attempt", "devtools_open", "right_click", "copy_text",
  "scroll", "click",
];
const GROUPS = ["", "video", "learning", "violations", "focus"] as const;
const VIOLATIONS = new Set(["devtools_open", "right_click", "copy_text", "download_tool_detected", "adblock_detected", "screenshot_attempt"]);

function eventColor(type: string): string {
  if (VIOLATIONS.has(type)) return "#EF4444";
  if (type.includes("idle") || type.startsWith("tab_")) return "#F59E0B";
  if (type.startsWith("video")) return "#10B981";
  if (type.includes("quiz") || type.includes("exam")) return "#3A8FE0";
  return "#8FA8CC";
}

const label = (type: string) => t(`behavior.ev_${type}`, { defaultValue: type });
const mmss = (s: unknown) => (typeof s === "number" ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");

/** Human summary of the metadata the moderator actually needs. */
function describe(ev: BehaviorEvent): string {
  const m = ev.metadata as Record<string, unknown>;
  const parts: string[] = [];
  if (m.lecture_id) parts.push(t("behavior.lectureN", { id: m.lecture_id }));
  if (ev.event_type.startsWith("video_")) {
    if (typeof m.position === "number") parts.push(t("behavior.atPosition", { pos: mmss(m.position) }));
    if (typeof m.duration === "number" && m.duration > 0) parts.push(t("behavior.watchedFor", { dur: formatDuration(m.duration) }));
    if (ev.event_type === "video_seek") parts.push(`${mmss(m.from)} → ${mmss(m.to)}`);
  }
  if (ev.event_type === "download_tool_detected" && m.user_agent) parts.push(String(m.user_agent).slice(0, 80));
  if (ev.event_type === "copy_text" && m.selected) parts.push(`“${String(m.selected).slice(0, 60)}”`);
  if (ev.event_type === "idle_end" && typeof m.idle_duration === "number") parts.push(formatDuration(m.idle_duration));
  return parts.join(" · ");
}

function Who({ id, name, phone }: { id: number; name?: string | null; phone?: string | null }) {
  const { canArea } = usePermissions();
  const text = name || phone || `#${id}`;
  return (
    <span style={{ display: "inline-flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
      {canArea("studentProfile")
        ? <Link to={`/students/${id}/profile`} style={{ fontSize: 13, fontWeight: 600, color: "var(--blue-400)", textDecoration: "none" }}><bdi>{text}</bdi></Link>
        : <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text-100)" }}><bdi>{text}</bdi></span>}
      {name && phone && <span style={{ fontSize: 11, color: "var(--text-500)", fontFamily: "monospace" }} dir="ltr">{phone}</span>}
    </span>
  );
}

export function BehaviorPage() {
  const [view, setView] = useState<"sessions" | "events">("events");
  const [eventType, setEventType] = useState("");
  const [group, setGroup] = useState<(typeof GROUPS)[number]>("");
  const [search, setSearch] = useState("");
  const [showNoise, setShowNoise] = useState(false);
  const term = search.trim() || undefined;
  const [sessPage, setSessPage] = usePage(term ?? "");
  const [evPage, setEvPage] = usePage(`${eventType}|${group}|${term}|${showNoise}`);

  const { data: sessions } = useGetBehaviorSessionsQuery({ page: sessPage, search: term }, { skip: view !== "sessions" });
  const { data: events } = useGetBehaviorEventsQuery({
    page: evPage, event_type: eventType || undefined, group: group || undefined, search: term,
    hide_noise: showNoise || eventType ? undefined : 1,
  }, { skip: view !== "events" });

  return (
    <div>
      <TopBar title={t("sidebar.behaviorTracking")} subtitle={t("behavior.realTimeStudentActivityMonitoring")} />
      <div style={{ padding: 28 }}>
        <div style={{ display: "flex", gap: 12, padding: "14px 18px", borderRadius: 12, marginBottom: 20,
          background: "rgba(201,144,32,0.08)", border: "1px solid rgba(201,144,32,0.25)" }}>
          <AlertTriangle size={16} style={{ color: "#C99020", flexShrink: 0, marginTop: 1 }} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: "#E4A832" }}>{t("behavior.heavyMonitoringActive")}</div>
            <div style={{ fontSize: 12, color: "#8A6210", marginTop: 2, lineHeight: 1.5 }}>{t("behavior.allStudentInteractionsAreRecorded")}</div>
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, marginBottom: 12, alignItems: "center", flexWrap: "wrap" }}>
          <div role="tablist" style={{ display: "flex", borderRadius: 10, border: "1px solid var(--border-dim)", overflow: "hidden" }}>
            {(["events", "sessions"] as const).map((v) => (
              <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} style={{
                padding: "9px 18px", fontSize: 12, fontWeight: 600, border: "none", cursor: "pointer", fontFamily: "inherit",
                background: view === v ? "linear-gradient(135deg, #1A5FA0, #0E3D75)" : "transparent",
                color: view === v ? "white" : "var(--text-500)",
              }}>{t(`behavior.${v}`)}</button>
            ))}
          </div>
          <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 300 }}>
            <Search size={13} style={{ position: "absolute", insetInlineStart: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-500)" }} />
            <input className="ce-input" style={{ paddingInlineStart: 34 }} value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder={t("behavior.searchStudent")} aria-label={t("behavior.searchStudent")} />
          </div>
          {view === "events" && (
            <select value={eventType} onChange={(e) => setEventType(e.target.value)} className="ce-input" style={{ width: "auto" }} aria-label={t("behavior.eventType")}>
              <option value="">{t("behavior.allEvents")}</option>
              {ALL_TYPES.map((v) => <option key={v} value={v}>{label(v)}</option>)}
            </select>
          )}
          <span style={{ fontSize: 12, color: "var(--text-500)", marginInlineStart: "auto" }}>
            {view === "sessions" ? t("behavior.sessionsCount", { count: sessions?.count ?? 0 }) : t("behavior.eventsCount", { count: events?.count ?? 0 })}
          </span>
        </div>

        {view === "events" && (
          <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap", alignItems: "center" }}>
            {GROUPS.map((g) => (
              <button key={g || "all"} aria-pressed={group === g} onClick={() => { setGroup(g); setEventType(""); }}
                className={group === g ? "btn-primary" : "btn-secondary"} style={{ padding: "5px 12px", fontSize: 11 }}>
                {t(`behavior.group_${g || "all"}`)}
              </button>
            ))}
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--text-500)", marginInlineStart: 8 }}>
              <input type="checkbox" checked={showNoise} onChange={(e) => setShowNoise(e.target.checked)} />
              {t("behavior.showScrollClick")}
            </label>
          </div>
        )}

        {view === "sessions" && (
          <div className="ce-card" style={{ overflow: "hidden" }}>
            <div style={{ display: "grid", gridTemplateColumns: "auto 1fr auto auto auto", gap: 16, padding: "10px 20px", borderBottom: "1px solid var(--border-dim)",
              fontSize: 10, fontWeight: 700, color: "var(--border-bright)", textTransform: "uppercase", letterSpacing: 0.8 }}>
              <div /> <div>{t("behavior.student")}</div> <div>{t("behavior.pageViews")}</div> <div>{t("behavior.idleTime")}</div> <div>{t("behavior.status")}</div>
            </div>
            {!sessions?.results?.length ? (
              <div style={{ textAlign: "center", padding: 40, color: "var(--text-500)", fontSize: 13 }}>{t("behavior.noSessionsRecordedYet")}</div>
            ) : sessions.results.map((s) => (
              <div key={s.id} className="ce-row" style={{ display: "grid", gridTemplateColumns: "auto 1fr auto auto auto", gap: 16, alignItems: "center" }}>
                <div style={{ width: 34, height: 34, borderRadius: 10, background: "rgba(26,95,160,0.15)", display: "flex", alignItems: "center", justifyContent: "center", color: "#3A8FE0" }}>
                  <Activity size={15} />
                </div>
                <div>
                  <Who id={s.user} name={s.user_name} phone={s.user_phone} />
                  <div style={{ fontSize: 11, color: "var(--text-500)" }}>{formatDate(s.started_at)}</div>
                </div>
                <div style={{ fontSize: 13, color: "var(--text-300)" }}>{s.page_views} {t("behavior.views")}</div>
                <span className={`badge ${s.total_idle_seconds > 300 ? "badge-red" : s.total_idle_seconds > 60 ? "badge-amber" : "badge-dim"}`}>
                  <Clock size={10} /> {formatDuration(s.total_idle_seconds)}
                </span>
                <span className={`badge ${s.ended_at ? "badge-dim" : "badge-green"}`}>{s.ended_at ? t("behavior.ended") : t("behavior.active")}</span>
              </div>
            ))}
            {sessions && <Pager page={sessions.page ?? sessPage} total={sessions.count} onChange={setSessPage} label={t("behavior.sessions")} />}
          </div>
        )}

        {view === "events" && (
          <div className="ce-card" style={{ overflow: "hidden" }}>
            {!events?.results?.length ? (
              <div style={{ textAlign: "center", padding: 40, color: "var(--text-500)", fontSize: 13 }}>{t("behavior.noEventsRecordedYet")}</div>
            ) : events.results.map((ev) => {
              const c = eventColor(ev.event_type);
              const detail = describe(ev);
              return (
                <div key={ev.id} className="ce-row" style={{ display: "grid", gridTemplateColumns: "minmax(180px, 1fr) minmax(150px, auto) minmax(0, 1.6fr) auto", gap: 14, alignItems: "center" }}>
                  <Who id={ev.user} name={ev.user_name} phone={ev.user_phone} />
                  <span className="badge" style={{ background: `${c}18`, color: c, border: `1px solid ${c}30`, fontSize: 10, justifySelf: "start" }}>
                    {label(ev.event_type)}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 11, color: "var(--text-300)", fontFamily: "monospace", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} dir="ltr" title={ev.page}>{ev.page}</div>
                    {detail && <div style={{ fontSize: 11, color: "var(--text-500)", marginTop: 2 }}>{detail}</div>}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-500)", whiteSpace: "nowrap" }}>{formatDate(ev.timestamp)}</div>
                </div>
              );
            })}
            {events && <Pager page={events.page ?? evPage} total={events.count} onChange={setEvPage} label={t("behavior.events")} />}
          </div>
        )}
      </div>
    </div>
  );
}
