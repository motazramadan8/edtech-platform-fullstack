import { useCallback, useEffect, useState } from "react";
import { examDraftKey, removeExamDraft, type DraftScope } from "@/lib/examDraft";
import { isRefusal, sendProblem, type SendProblem } from "@/lib/submitRetry";
import { dropUnsent, loadUnsent, type UnsentSubmit } from "@/lib/unsentExam";

/** What the start screen says about the answers of the sitting before (lib/unsentExam.ts). */
export type UnsentState =
  | { kind: "sending" | "retrying"; busy: boolean; sendNow: () => void }
  | { kind: "sent" }
  | { kind: "refused"; message: string | null }
  | null;

/** Is this answer final for the stored submit? A sign-out (401) is not: it goes out after the next sign-in. */
export const settles = (error: unknown) => isRefusal(error) && (error as { status?: unknown }).status !== 401;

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
      setWaiting(null);
    };
    setBusy(true);
    try {
      await send(waiting);
      over();
      setEnd({ kind: "sent" });
    } catch (error) {
      const problem = sendProblem(error, fail, true);
      setFail(problem);
      if (settles(error)) {
        over();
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

  if (waiting) return { kind: fail ? "retrying" : "sending", busy, sendNow: () => void sendIt() };
  return end;
}
