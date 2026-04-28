import { useState } from "react";
import { Activity, Clock, AlertTriangle, ChevronLeft, ChevronRight } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { useGetBehaviorSessionsQuery, useGetBehaviorEventsQuery } from "@/services/reportsApi";
import { formatDate, formatDuration } from "@/lib/utils";

const EVENT_TYPES = [
  { value: "", label: "All Events" },
  { value: "page_view",   label: "Page View"   }, { value: "idle_start",  label: "Idle Start"  },
  { value: "idle_end",    label: "Idle End"    }, { value: "video_play",  label: "Video Play"  },
  { value: "video_pause", label: "Video Pause" }, { value: "video_complete","label": "Video Complete" },
  { value: "quiz_start",  label: "Quiz Start"  }, { value: "quiz_submit", label: "Quiz Submit" },
  { value: "exam_start",  label: "Exam Start"  }, { value: "exam_submit", label: "Exam Submit" },
  { value: "tab_blur",    label: "Tab Blur"    }, { value: "tab_focus",   label: "Tab Focus"   },
  { value: "devtools_open","label": "DevTools Open" }, { value: "right_click","label": "Right Click" },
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
      <TopBar title="Behavior Tracking" subtitle="Real-time student activity monitoring" />
      <div style={{ padding: "28px" }}>

        {/* Warning banner */}
        <div style={{
          display: "flex", gap: 12, padding: "14px 18px", borderRadius: 12, marginBottom: 20,
          background: "rgba(201,144,32,0.08)", border: "1px solid rgba(201,144,32,0.25)",
        }}>
          <AlertTriangle size={16} style={{ color: "#C99020", flexShrink: 0, marginTop: 1 }} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: "#E4A832" }}>Heavy Monitoring Active</div>
            <div style={{ fontSize: 12, color: "#8A6210", marginTop: 2, lineHeight: 1.5 }}>
              All student interactions are recorded — page views, scrolls, clicks, video watch time, idle periods,
              tab switches, exam/quiz activity, devtools detection, and more.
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

          <span style={{ fontSize: 12, color: "#4A6480", marginLeft: "auto" }}>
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
              <div /> <div>Student</div> <div>Page Views</div> <div>Idle Time</div> <div>Status</div>
            </div>
            {!sessions?.results?.length ? (
              <div style={{ textAlign: "center", padding: "40px", color: "#4A6480", fontSize: 13 }}>No sessions recorded yet</div>
            ) : sessions.results.map((s) => (
              <div key={s.id} className="ce-row" style={{ display: "grid", gridTemplateColumns: "auto 1fr auto auto auto", gap: 16, alignItems: "center" }}>
                <div style={{ width: 34, height: 34, borderRadius: 10, background: "rgba(26,95,160,0.15)", display: "flex", alignItems: "center", justifyContent: "center", color: "#3A8FE0" }}>
                  <Activity size={15} />
                </div>
                <div>
                  <div style={{ fontSize: 13, fontFamily: "monospace", color: "#EDF2FA" }}>{s.user_phone ?? `User #${s.user}`}</div>
                  <div style={{ fontSize: 11, color: "#4A6480" }}>{formatDate(s.started_at)}</div>
                </div>
                <div style={{ fontSize: 13, color: "#8FA8CC" }}>{s.page_views} views</div>
                <span className={`badge ${s.total_idle_seconds > 300 ? "badge-red" : s.total_idle_seconds > 60 ? "badge-amber" : "badge-dim"}`}>
                  <Clock size={10} /> {formatDuration(s.total_idle_seconds)}
                </span>
                <span className={`badge ${s.ended_at ? "badge-dim" : "badge-green"}`}>
                  {s.ended_at ? "Ended" : "Active"}
                </span>
              </div>
            ))}
            {sessions && sessions.count > 20 && (
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 20px", borderTop: "1px solid #1A2E48" }}>
                <span style={{ fontSize: 11, color: "#4A6480" }}>Page {sessPage}</span>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn-secondary" disabled={!sessions.previous} onClick={() => setSessPage(p => p - 1)} style={{ padding: "6px 12px", fontSize: 11 }}><ChevronLeft size={12} /></button>
                  <button className="btn-secondary" disabled={!sessions.next} onClick={() => setSessPage(p => p + 1)} style={{ padding: "6px 12px", fontSize: 11 }}><ChevronRight size={12} /></button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Events */}
        {view === "events" && (
          <div className="ce-card" style={{ overflow: "hidden" }}>
            {!events?.results?.length ? (
              <div style={{ textAlign: "center", padding: "40px", color: "#4A6480", fontSize: 13 }}>No events recorded yet</div>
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
                    User #{ev.user} · {new Date(ev.timestamp).toLocaleTimeString()}
                  </div>
                  {Object.keys(ev.metadata).length > 0 && (
                    <pre style={{ fontSize: 10, color: "#2E5080", fontFamily: "monospace", marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>
                      {JSON.stringify(ev.metadata)}
                    </pre>
                  )}
                </div>
              </div>
            ))}
            {events && events.count > 20 && (
              <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 20px", borderTop: "1px solid #1A2E48" }}>
                <span style={{ fontSize: 11, color: "#4A6480" }}>Page {evPage}</span>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn-secondary" disabled={!events.previous} onClick={() => setEvPage(p => p - 1)} style={{ padding: "6px 12px", fontSize: 11 }}><ChevronLeft size={12} /></button>
                  <button className="btn-secondary" disabled={!events.next} onClick={() => setEvPage(p => p + 1)} style={{ padding: "6px 12px", fontSize: 11 }}><ChevronRight size={12} /></button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
