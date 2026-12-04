/**
 * In-video question rules for the player, pure and framework-free (docs/design/interactive-lectures.md §3).
 *
 * The SOURCE is frontend/src/lib/interactive/machine.ts. scripts/flags.py gen copies it to the dashboard (the
 * studio's "preview as student" uses the same rules); scripts/flags.py check fails CI if the copies differ.
 *
 * A gate is an in-video question; `completed` comes from the server (`continue`: answered once; `retry`: answered
 * correctly; or completed in an earlier viewing). Rules:
 *  - a forward seek (progress bar, ±5 / ±10 s, chapter jump) never lands past the first incomplete gate;
 *  - a backward seek is always allowed;
 *  - playback that reaches a gate (TRIGGER_LEAD early) pauses on it;
 *  - playback that drifted past an open gate (a missed time update, a native control) is sent back to it.
 */
export interface Gate { id: number; at: number; completed: boolean }
export interface ChapterMark { id: number; title: string; start_seconds: number }

/** Fire this many seconds before the gate, so a time update never skips over it at normal speeds. */
export const TRIGGER_LEAD = 0.25
/** How far past an open gate playback may be before it is sent back. */
export const DRIFT_TOLERANCE = 0.5

/** The earliest incomplete gate (whatever the input order), or null. */
export function openGate(gates: readonly Gate[]): Gate | null {
  let first: Gate | null = null
  for (const gate of gates) {
    if (!gate.completed && (first === null || gate.at < first.at)) first = gate
  }
  return first
}

/** Where a seek from `from` to `to` may land. */
export function clampSeek(gates: readonly Gate[], from: number, to: number): number {
  if (to <= from) return to
  const gate = openGate(gates)
  return gate !== null && to > gate.at ? gate.at : to
}

/** The gate to ask now, or null. */
export function dueGate(gates: readonly Gate[], current: number): Gate | null {
  const gate = openGate(gates)
  return gate !== null && current >= gate.at - TRIGGER_LEAD ? gate : null
}

/** Where to send playback that is past an open gate, or null when it is not. */
export function driftTarget(gates: readonly Gate[], current: number): number | null {
  const gate = openGate(gates)
  return gate !== null && current > gate.at + DRIFT_TOLERANCE ? gate.at : null
}

/** Index of the chapter playing at `t` (chapters sorted by start), -1 when there are none. */
export function chapterIndexAt(chapters: readonly ChapterMark[], t: number): number {
  let index = -1
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].start_seconds <= t) index = i
    else break
  }
  return index
}

/** A copy of `gates` with gate `id` completed. */
export function completeGate(gates: readonly Gate[], id: number): Gate[] {
  return gates.map((gate) => (gate.id === id ? { ...gate, completed: true } : gate))
}
