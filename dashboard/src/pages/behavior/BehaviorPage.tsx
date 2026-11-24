import { useState } from "react";
import { Activity, Clock, AlertTriangle } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { useGetBehaviorSessionsQuery, useGetBehaviorEventsQuery } from "@/services/reportsApi";
import { formatDate, formatDuration } from "@/lib/utils";
import { Pager } from "@/components/lib/Pagination";
import { t } from "@/i18n";

const EVENT_TYPES = [
  { value: "", label: t("behavior.allEvents") },
  { value: "page_view",   label: t("behavior.pageView")   }, { value: "idle_start",  label: t("behavior.idleStart")  },
  { value: "idle_end",    label: t("behavior.idleEnd")    }, { value: "video_play",  label: t("behavior.videoPlay")  },
  { value: "video_pause", label: t("behavior.videoPause") }, { value: "video_complete","label": t("behavior.videoComplete") },
  { value: "quiz_start",  label: t("behavior.quizStart")  }, { value: "quiz_submit", label: t("behavior.quizSubmit") },
  { value: "exam_start",  label: t("behavior.examStart")  }, { value: "exam_submit", label: t("behavior.examSubmit") },
  { value: "tab_blur",    label: t("behavior.tabBlur")    }, { value: "tab_focus",   label: t("behavior.tabFocus")   },
  { value: "devtools_open","label": t("behavior.devtoolsOpen") }, { value: "right_click","label": t("behavior.rightClick") },
];

function eventColor(type: string): string {
  if (type.includes("idle") || type === "tab_blur") return "#F59E0B";
  if (type.includes("video")) return "#10B981";
  if (type.includes("quiz") || type.includes("exam")) return "#3A8FE0";
  if (type === "devtools_open" || type === "right_click") return "#EF4444";
  return "#8FA8CC";
}

export function BehaviorPage() {
  const [view, setView] = useState<"sessions" | "events">("sessions");
  const [eventType, setEventType] = useState("");
  const [sessPage, setSessPage] = useState(1);
  const [evPage, setEvPage] = useState(1);

  const { data: sessions } = useGetBehaviorSessionsQuery({ page: sessPage });
  const { data: events } = useGetBehaviorEventsQuery({ page: evPage, event_type: eventType || undefined });

  return (
    <div>
      <TopBar title={t("behavior.behaviorTracking")} subtitle={t("behavior.realTimeStudentActivityMonitoring")} />
      <div style={{ padding: "28px" }}>

        {/* Warning banner */}
        <div style={{
          display: "flex", gap: 12, padding: "14px 18px", borderRadius: 12, marginBottom: 20,
          background: "rgba(201,144,32,0.08)", border: "1px solid rgba(201,144,32,0.25)",
        }}>
          <AlertTriangle size={16} style={{ color: "#C99020", flexShrink: 0, marginTop: 1 }} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: "#E4A832" }}>{t("behavior.heavyMonitoringActive")}</div>
            <div style={{ fontSize: 12, color: "#8A6210", marginTop: 2, lineHeight: 1.5 }}>
              {t("behavior.allStudentInteractionsAreRecorded")}
            </div>
          </div>
        </div>

        {/* Toggle + filter */}
        <div style={{ display: "flex", gap: 10, marginBottom: 16, alignItems: "center" }}>
          <div style={{ display: "flex", borderRadius: 10, border: "1px solid #1A2E48", overflow: "hidden" }}>
            {(["sessions", "events"] as const).map((v) => (
              <button key={v} onClick={() => setView(v)} style={{
                padding: "9px 18px", fontSize: 12, fontWeight: 600, border: "none", cursor: "pointer",
                fontFamily: "'Alexandria', sans-serif", textTransform: "capitalize",
                background: view === v ? "linear-gradient(135deg, #1A5FA0, #0E3D75)" : "transparent",
                color: view === v ? "white" : "#4A6480", transition: "all 0.2s",
              }}>{v}</button>
            ))}
          </div>

          {view === "events" && (
            <select
              value={eventType}
              onChange={(e) => { setEventType(e.target.value); setEvPage(1); }}
              className="ce-input"
              style={{ width: "auto" }}
            >
              {EVENT_TYPES.map(({ value, label }) => (
                <option key={value} value={value} style={{ background: "#0C1728" }}>{label}</option>
              ))}
            </select>
          )}

          <span style={{ fontSize: 12, color: "#4A6480", marginInlineStart: "auto" }}>
            {view === "sessions" ? `${sessions?.count ?? 0} sessions` : `${events?.count ?? 0} events`}
          </span>
        </div>

        {/* Sessions */}
        {view === "sessions" && (
          <div className="ce-card" style={{ overflow: "hidden" }}>
            <div style={{
              display: "grid", gridTemplateColumns: "auto 1fr auto auto auto",
              gap: 16, padding: "10px 20px", borderBottom: "1px solid #1A2E48",
              fontSize: 10, fontWeight: 700, color: "#2E5080", textTransform: "uppercase", letterSpacing: 0.8,
            }}>
              <div /> <div>{t("behavior.student")}</div> <div>{t("behavior.pageViews")}</div> <div>{t("behavior.idleTime")}</div> <div>{t("behavior.status")}</div>
            </div>
            {!sessions?.results?.length ? (
              <div style={{ textAlign: "center", padding: "40px", color: "#4A6480", fontSize: 13 }}>{t("behavior.noSessionsRecordedYet")}</div>
            ) : sessions.results.map((s) => (
              <div key={s.id} className="ce-row" style={{ display: "grid", gridTemplateColumns: "auto 1fr auto auto auto", gap: 16, alignItems: "center" }}>
                <div style={{ width: 34, height: 34, borderRadius: 10, background: "rgba(26,95,160,0.15)", display: "flex", alignItems: "center", justifyContent: "center", color: "#3A8FE0" }}>
                  <Activity size={15} />
                </div>
                <div>
                  <div style={{ fontSize: 13, fontFamily: "monospace", color: "#EDF2FA" }}>{s.user_phone ?? `User #${s.user}`}</div>
                  <div style={{ fontSize: 11, color: "#4A6480" }}>{formatDate(s.started_at)}</div>
                </div>
                <div style={{ fontSize: 13, color: "#8FA8CC" }}>{s.page_views} {t("behavior.views")}</div>
                <span className={`badge ${s.total_idle_seconds > 300 ? "badge-red" : s.total_idle_seconds > 60 ? "badge-amber" : "badge-dim"}`}>
                  <Clock size={10} /> {formatDuration(s.total_idle_seconds)}
                </span>
                <span className={`badge ${s.ended_at ? "badge-dim" : "badge-green"}`}>
                  {s.ended_at ? "Ended" : "Active"}
                </span>
              </div>
            ))}
            {sessions && <Pager page={sessions.page ?? sessPage} total={sessions.count} onChange={setSessPage} label={t("behavior.sessions")} />}
          </div>
        )}

        {/* Events */}
        {view === "events" && (
          <div className="ce-card" style={{ overflow: "hidden" }}>
            {!events?.results?.length ? (
              <div style={{ textAlign: "center", padding: "40px", color: "#4A6480", fontSize: 13 }}>{t("behavior.noEventsRecordedYet")}</div>
            ) : events.results.map((ev) => (
              <div key={ev.id} className="ce-row" style={{ gap: 12, alignItems: "flex-start" }}>
                <div style={{ width: 7, height: 7, borderRadius: "50%", background: eventColor(ev.event_type), flexShrink: 0, marginTop: 5 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 3 }}>
                    <span className="badge" style={{ background: `${eventColor(ev.event_type)}18`, color: eventColor(ev.event_type), border: `1px solid ${eventColor(ev.event_type)}30`, fontSize: 10 }}>
                      {ev.event_type}
                    </span>
                    <span style={{ fontSize: 11, color: "#4A6480", fontFamily: "monospace" }}>{ev.page}</span>
                  </div>
                  <div style={{ fontSize: 11, color: "#2E5080", fontFamily: "monospace" }}>
                    {t("behavior.user")}{ev.user} · {new Date(ev.timestamp).toLocaleTimeString()}
                  </div>
                  {Object.keys(ev.metadata).length > 0 && (
                    <pre style={{ fontSize: 10, color: "#2E5080", fontFamily: "monospace", marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>
                      {JSON.stringify(ev.metadata)}
                    </pre>
                  )}
                </div>
              </div>
            ))}
            {events && <Pager page={events.page ?? evPage} total={events.count} onChange={setEvPage} label={t("behavior.events")} />}
          </div>
        )}
      </div>
    </div>
  );
}
