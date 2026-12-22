/**
 * The redesigned student follow-up (behaviour) screen (docs/design/redesign.md §3.2), shown for
 * staff_ui_v2 = 'v2' only (BehaviorPage picks it; the route keeps FlagRoute behavior_tracking and RequireArea
 * behavior). Behaviour data concerns minors: this screen shows exactly the fields the current one shows, from the
 * same calls with the same filters (useBehavior, shared), and nothing else. Profile links only with the
 * student-profile area, as today.
 */
import { Link } from "react-router-dom";
import { AlertTriangle, Clock } from "lucide-react";
import { StaffSurface } from "@/components/StaffSurface";
import { FOCUS } from "@/components/kit/styles";
import { Chip, SearchInput, Select, StaffTopBar, Table, TablePager, Tabs, type ChipTone, type Column } from "@/components/kit/ui";
import { t } from "@/i18n";
import { formatDate } from "@/lib/academic";
import { usePermissions } from "@/lib/permissions";
import { cn, formatDurationV2 } from "@/lib/utils";
import type { BehaviorEvent, BehaviorSession } from "@/types";
import { ALL_TYPES, GROUPS, VIOLATIONS, describe, label, useBehavior } from "../useBehavior";

/** The event's family, in the current screen's colour order (violations, focus, video, learning, other). */
function eventTone(type: string): ChipTone {
  if (VIOLATIONS.has(type)) return "bad";
  if (type.includes("idle") || type.startsWith("tab_")) return "warn";
  if (type.startsWith("video")) return "good";
  if (type.includes("quiz") || type.includes("exam")) return "primary";
  return "neutral";
}

function Who({ id, name, phone, profileLinks }: { id: number; name?: string | null; phone?: string | null; profileLinks: boolean }) {
  const text = name || phone || `#${id}`;
  return (
    <span className="inline-flex flex-wrap items-baseline gap-1.5">
      {profileLinks
        ? <Link to={`/students/${id}/profile`} className={cn("font-semibold text-ui-primary-ink hover:underline", FOCUS)}><bdi>{text}</bdi></Link>
        : <span className="font-semibold"><bdi>{text}</bdi></span>}
      {name && phone && <span className="font-mono text-xs text-ui-ink-muted" dir="ltr">{phone}</span>}
    </span>
  );
}

export function BehaviorV2() {
  const {
    view, setView, eventType, setEventType, group, setGroup, search, setSearch, showNoise, setShowNoise,
    sessPage, setSessPage, evPage, setEvPage, sessions, events,
  } = useBehavior();
  const profileLinks = usePermissions().canArea("studentProfile");

  const sessionColumns: Column<BehaviorSession>[] = [
    {
      key: "student", header: t("behavior.student"),
      cell: (s) => (
        <span className="flex flex-col gap-0.5">
          <Who id={s.user} name={s.user_name} phone={s.user_phone} profileLinks={profileLinks} />
          <span className="text-xs text-ui-ink-muted">{formatDate(s.started_at)}</span>
        </span>
      ),
    },
    { key: "views", header: t("behavior.pageViews"), align: "end", cell: (s) => <span className="text-ui-ink-soft">{s.page_views} {t("behavior.views")}</span> },
    {
      key: "idle", header: t("behavior.idleTime"), align: "end",
      cell: (s) => (
        <Chip tone={s.total_idle_seconds > 300 ? "bad" : s.total_idle_seconds > 60 ? "warn" : "neutral"}>
          <Clock size={11} aria-hidden="true" /> {formatDurationV2(s.total_idle_seconds)}
        </Chip>
      ),
    },
    { key: "status", header: t("behavior.status"), align: "end", cell: (s) => <Chip tone={s.ended_at ? "neutral" : "good"}>{s.ended_at ? t("behavior.ended") : t("behavior.active")}</Chip> },
  ];

  const eventColumns: Column<BehaviorEvent>[] = [
    { key: "student", header: t("behavior.student"), cell: (ev) => <Who id={ev.user} name={ev.user_name} phone={ev.user_phone} profileLinks={profileLinks} /> },
    { key: "type", header: t("behavior.eventType"), cell: (ev) => <Chip tone={eventTone(ev.event_type)}>{label(ev.event_type)}</Chip> },
    {
      key: "page", header: t("behaviorV2.page"), className: "max-w-[420px]",
      cell: (ev) => {
        const detail = describe(ev);
        return (
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-mono text-xs text-ui-ink-soft" dir="ltr" title={ev.page}>{ev.page}</span>
            {detail && <span className="mt-0.5 text-xs text-ui-ink-muted">{detail}</span>}
          </span>
        );
      },
    },
    { key: "time", header: t("behaviorV2.time"), align: "end", cell: (ev) => <span className="whitespace-nowrap text-xs text-ui-ink-muted">{formatDate(ev.timestamp)}</span> },
  ];

  return (
    <StaffSurface className="flex flex-col">
      <div data-screen="behavior-v2" data-view={view} className="contents">
        <StaffTopBar title={t("sidebar.behaviorTracking")} eyebrow={t("behavior.realTimeStudentActivityMonitoring")} />

        <div className="flex flex-col gap-4 p-6">
          <div role="note" className="flex gap-3 rounded-2xl border border-ui-line bg-ui-warn-bg px-4 py-3.5">
            <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-ui-warn" />
            <div>
              <div className="text-[13.5px] font-semibold text-ui-ink">{t("behavior.heavyMonitoringActive")}</div>
              <div className="mt-0.5 text-[13px] leading-relaxed text-ui-ink-soft">{t("behavior.allStudentInteractionsAreRecorded")}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Tabs label={t("sidebar.behaviorTracking")} value={view} onChange={setView}
              tabs={(["events", "sessions"] as const).map((v) => ({ id: v, label: t(`behavior.${v}`) }))} />
            <SearchInput label={t("behavior.searchStudent")} className="w-full sm:w-72" value={search} onChange={(e) => setSearch(e.target.value)} />
            {view === "events" && (
              <Select className="w-auto" value={eventType} onChange={(e) => setEventType(e.target.value)} aria-label={t("behavior.eventType")}>
                <option value="">{t("behavior.allEvents")}</option>
                {ALL_TYPES.map((v) => <option key={v} value={v}>{label(v)}</option>)}
              </Select>
            )}
            <span className="ms-auto text-[13px] text-ui-ink-muted">
              {view === "sessions" ? t("behavior.sessionsCount", { count: sessions?.count ?? 0 }) : t("behavior.eventsCount", { count: events?.count ?? 0 })}
            </span>
          </div>

          {view === "events" && (
            <div className="flex flex-wrap items-center gap-1.5">
              {GROUPS.map((g) => (
                <button key={g || "all"} type="button" aria-pressed={group === g} onClick={() => { setGroup(g); setEventType(""); }}
                  className={cn("rounded-full border px-3 py-1 text-xs font-semibold", FOCUS,
                    group === g ? "border-ui-primary bg-ui-primary text-ui-on-primary" : "border-ui-line bg-ui-card text-ui-ink-soft hover:border-ui-line-strong")}>
                  {t(`behavior.group_${g || "all"}`)}
                </button>
              ))}
              <label className="ms-2 inline-flex items-center gap-1.5 text-xs text-ui-ink-muted">
                <input type="checkbox" className="accent-ui-primary" checked={showNoise} onChange={(e) => setShowNoise(e.target.checked)} />
                {t("behavior.showScrollClick")}
              </label>
            </div>
          )}

          {view === "sessions" && (
            <>
              <Table stickyHeader caption={t("behavior.sessions")} columns={sessionColumns} rows={sessions?.results ?? []}
                rowKey={(s) => s.id} empty={t("behavior.noSessionsRecordedYet")} />
              {sessions && <TablePager page={sessions.page ?? sessPage} total={sessions.count} onChange={setSessPage} />}
            </>
          )}

          {view === "events" && (
            <>
              <Table stickyHeader caption={t("behavior.events")} columns={eventColumns} rows={events?.results ?? []}
                rowKey={(ev) => ev.id} empty={t("behavior.noEventsRecordedYet")} />
              {events && <TablePager page={events.page ?? evPage} total={events.count} onChange={setEvPage} />}
            </>
          )}
        </div>
      </div>
    </StaffSurface>
  );
}
