import { useCallback, useEffect, useState } from "react";
import { examDraftKey, removeExamDraft, type DraftScope } from "@/lib/examDraft";
import { sendProblem, type SendProblem } from "@/lib/submitRetry";
import { dropUnsent, loadUnsent, sameSitting, sendFinal, type UnsentSubmit } from "@/lib/unsentExam";

/** What the start screen says about the answers of the sitting before (lib/unsentExam.ts). */
export type UnsentState =
  | { kind: "sending" | "retrying"; busy: boolean; sendNow: () => void }
  | { kind: "sent" }
  | { kind: "refused"; message: string | null }
  /** not taken now, for a reason that may pass: still in this browser, tried again on the next visit */
  | { kind: "held"; message: string | null; busy: boolean; sendNow: () => void }
  | null;

/**
 * Is this answer the server's decision about these answers? Only then may the stored submit go: it looked at them (400), or
 * the exam's own rules refuse them (courses/views.py `_REFUSAL_TEXT`). Everything else can pass: signed out, the service
 * paused, exams switched off, content hidden or locked, access that ended and is renewed, a proxy's own 403.
 */
const FINAL_CODES = ["closed", "attempts_used_up"];
export function settles(error: unknown): boolean {
  const { status, data } = (error && typeof error === "object" ? error : {}) as { status?: unknown; data?: unknown };
  const code = data && typeof data === "object" ? (data as { code?: unknown }).code : undefined;
  return status === 400 || (status === 403 && FINAL_CODES.includes(code as string));
}

/** Sends what an earlier visit left behind, with the same waits as the exam itself. `look`: the start screen is shown. */
export function useUnsentSubmit(scope: DraftScope, look: boolean, send: (body: UnsentSubmit) => Promise<unknown>): UnsentState {
  const { userId, courseId, assessmentId } = scope;
  const [waiting, setWaiting] = useState<UnsentSubmit | null>(null);
  const [fail, setFail] = useState<SendProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [end, setEnd] = useState<{ kind: "sent" } | { kind: "refused"; message: string | null } | null>(null);

  const [lookedAt, setLookedAt] = useState<string | null>(null);
  const place = look ? `${userId}:${courseId}:${assessmentId}` : null;
  if (place !== lookedAt) {   // the start screen appeared, or it is another exam's
    setLookedAt(place);
    setWaiting(place ? loadUnsent(scope) : null);
    setFail(null);
    setEnd(null);
  }

  const sendIt = useCallback(async () => {
    if (!waiting || busy) return;
    const at = { userId, courseId, assessmentId };
    const over = () => {
      dropUnsent(at, waiting);
      if (waiting.started_at) removeExamDraft(examDraftKey(at, waiting.started_at));
      const next = loadUnsent(at);   // another sitting's, if one waits too
      setWaiting(next && !sameSitting(next, waiting) ? next : null);
    };
    setBusy(true);
    try {
      await sendFinal(at, waiting, send);
      over();
      setFail(null);
      setEnd({ kind: "sent" });
    } catch (error) {
      const problem = sendProblem(error, fail, true);
      setFail(problem);
      if (settles(error)) {
        over();
        setFail(null);
        setEnd({ kind: "refused", message: problem.kind === "refused" ? problem.message : null });
      }
    } finally {
      setBusy(false);
    }
  }, [waiting, busy, fail, send, userId, courseId, assessmentId]);

  useEffect(() => {
    if (!waiting || busy || fail?.kind === "refused") return;
    const id = setTimeout(() => void sendIt(), fail ? fail.waitMs : 0);
    return () => clearTimeout(id);
  }, [waiting, busy, fail, sendIt]);

  if (waiting && fail?.kind === "refused") return { kind: "held", message: fail.message, busy, sendNow: () => void sendIt() };
  if (waiting) return { kind: fail ? "retrying" : "sending", busy, sendNow: () => void sendIt() };
  return end;
}
