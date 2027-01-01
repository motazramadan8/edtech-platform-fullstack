/**
 * Student follow-up (behaviour): the event types and groups, the event descriptions, and the filters and the two
 * calls (sessions, events). Shared by the current and the redesigned screens; moved here unchanged from
 * BehaviorPage.tsx, so both show exactly the same fields.
 */
import { useState } from "react";
import { useGetBehaviorEventsQuery, useGetBehaviorSessionsQuery } from "@/services/reportsApi";
import { formatDuration } from "@/lib/utils";
import { usePage } from "@/lib/pagination";
import type { BehaviorEvent } from "@/types";
import { t } from "@/i18n";

/** Every event type the platform records (backend tracking.models.BehaviorEvent.EVENT_TYPES). */
export const ALL_TYPES = [
  "page_view", "video_play", "video_pause", "video_seek", "video_complete", "quiz_start", "quiz_submit",
  "exam_start", "exam_submit", "session_start", "session_end", "idle_start", "idle_end", "tab_blur", "tab_focus",
  "download_tool_detected", "adblock_detected", "screenshot_attempt", "devtools_open", "right_click", "copy_text",
  "scroll", "click",
];
export const GROUPS = ["", "video", "learning", "violations", "focus"] as const;
export const VIOLATIONS = new Set(["devtools_open", "right_click", "copy_text", "download_tool_detected", "adblock_detected", "screenshot_attempt"]);

export const label = (type: string) => t(`behavior.ev_${type}`, { defaultValue: type });
const mmss = (s: unknown) => (typeof s === "number" ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");

/** Human summary of the metadata the moderator actually needs. The redesigned screen passes formatDurationV2 (units in its language). */
export function describe(ev: BehaviorEvent, duration: (seconds: number) => string = formatDuration): string {
  const m = ev.metadata as Record<string, unknown>;
  const parts: string[] = [];
  if (m.lecture_id) parts.push(t("behavior.lectureN", { id: m.lecture_id }));
  if (ev.event_type.startsWith("video_")) {
    if (typeof m.position === "number") parts.push(t("behavior.atPosition", { pos: mmss(m.position) }));
    if (typeof m.duration === "number" && m.duration > 0) parts.push(t("behavior.watchedFor", { dur: duration(m.duration) }));
    if (ev.event_type === "video_seek") parts.push(`${mmss(m.from)} → ${mmss(m.to)}`);
  }
  if (ev.event_type === "download_tool_detected" && m.user_agent) parts.push(String(m.user_agent).slice(0, 80));
  if (ev.event_type === "copy_text" && m.selected) parts.push(`“${String(m.selected).slice(0, 60)}”`);
  if (ev.event_type === "idle_end" && typeof m.idle_duration === "number") parts.push(duration(m.idle_duration));
  return parts.join(" · ");
}

/** The view (events / sessions), the filters, the two pages and the two calls (only the open view's is made). */
export function useBehavior() {
  const [view, setView] = useState<"sessions" | "events">("events");
  const [eventType, setEventType] = useState("");
  const [group, setGroup] = useState<(typeof GROUPS)[number]>("");
  const [search, setSearch] = useState("");
  const [showNoise, setShowNoise] = useState(false);
  const term = search.trim() || undefined;
  const [sessPage, setSessPage] = usePage(term ?? "", "sessions_page");
  const [evPage, setEvPage] = usePage(`${eventType}|${group}|${term}|${showNoise}`);

  const { data: sessions } = useGetBehaviorSessionsQuery({ page: sessPage, search: term }, { skip: view !== "sessions" });
  const { data: events } = useGetBehaviorEventsQuery({
    page: evPage, event_type: eventType || undefined, group: group || undefined, search: term,
    hide_noise: showNoise || eventType ? undefined : 1,
  }, { skip: view !== "events" });

  return {
    view, setView, eventType, setEventType, group, setGroup, search, setSearch, showNoise, setShowNoise,
    sessPage, setSessPage, evPage, setEvPage, sessions, events,
  };
}
