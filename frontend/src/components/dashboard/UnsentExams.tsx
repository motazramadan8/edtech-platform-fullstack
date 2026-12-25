import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import type { DraftScope } from "@/lib/examDraft";
import { useModuleOn } from "@/lib/features";
import { unsentExams, type UnsentSubmit } from "@/lib/unsentExam";
import { useUnsentSubmit } from "@/pages/dashboard/useUnsentSubmit";
import { useMeQuery } from "@/services/authApi";
import { useSubmitAssessmentMutation } from "@/services/coursesApi";

function signedInAs(): string | null {
  try { return localStorage.getItem("sessionUserId") || null; } catch { return null; }
}

/** One exam whose time ended before its answers reached the server: sent from whatever page the student is on. */
function UnsentExam({ scope }: { scope: DraftScope }) {
  const { t } = useTranslation();
  const { data: me } = useMeQuery();
  const on = useModuleOn("exams");
  const [submit] = useSubmitAssessmentMutation();
  const { courseId, assessmentId } = scope;
  const send = useCallback((body: UnsentSubmit) => submit({ courseId, assessmentId, ...body }).unwrap(), [submit, courseId, assessmentId]);
  // never under another account than the one that wrote them
  const unsent = useUnsentSubmit(scope, on && String(me?.id) === String(scope.userId), send);
  if (!unsent || unsent.kind === "sending") return null;   // usually over in a moment: nothing to say yet
  return (
    <p data-unsent-exam={unsent.kind} role={unsent.kind === "refused" ? "alert" : "status"}
      className="m-0 mb-4 rounded-xl border border-border bg-card px-4 py-3 text-sm font-semibold text-foreground">
      {t(`quiz.unsent.elsewhere.${unsent.kind}`)}
      {unsent.kind === "refused" && unsent.message ? <> <bdi>{unsent.message}</bdi></> : null}{" "}
      <Link to={unsent.kind === "sent" ? "/results" : `/courses/${courseId}/assessments/${assessmentId}`} className="font-bold underline">
        {t(unsent.kind === "sent" ? "quiz.myResults" : "quiz.unsent.elsewhere.open")}
      </Link>
    </p>
  );
}

/** On every page of the student app but the exams: an exam page sends its own (AssessmentPage). */
export function UnsentExams() {
  const { pathname } = useLocation();
  const [exams] = useState(() => {   // read once per page: a line stays while its answer is shown
    const user = signedInAs();
    return user ? unsentExams(user) : [];
  });
  if (/^\/courses\/\d+\/assessments\//.test(pathname)) return null;
  return <>{exams.map((e) => <UnsentExam key={`${e.courseId}:${e.assessmentId}`} scope={e} />)}</>;
}
