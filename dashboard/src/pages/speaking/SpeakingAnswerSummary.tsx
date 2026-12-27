/** A SPEAKING answer inside the grading screen: its AI points and the way to the full review (screen 59). */
import { Link } from "react-router-dom";
import { Mic } from "lucide-react";
import { t } from "@/i18n";
import { btnClass } from "@/components/kit/styles";
import { useSpeakingEnabled } from "./useSpeakingEnabled";
import { isSpeakingAnswer, pointsText, pointsTotal } from "./reviewData";
import type { SpeakingReview } from "@/services/speakingApi";

/** Drawn only with the feature on and a recording in the record: with it off a stored snapshot is never shown. */
export function SpeakingAnswerSummary({ review, userId, attemptId, questionId }: { review: SpeakingReview; userId: number; attemptId: number; questionId: number }) {
  const href = `/exams/review/${userId}/speaking/${questionId}?attempt=${attemptId}`;
  const enabled = useSpeakingEnabled();
  if (!enabled || !isSpeakingAnswer(review)) return null;
  const noRecording = !review.recording_id;
  // no points ({}): the recording is still being reviewed, or the AI could not score it. That is not a zero.
  const ai = review.points && Object.keys(review.points).length > 0 ? pointsTotal(review.points) : null;
  const max = review.max_points ? pointsTotal(review.max_points) : null;
  return (
    <div data-speaking-answer className="flex flex-wrap items-center gap-3 rounded-xl border border-ui-line bg-ui-sunken px-3.5 py-3">
      <Mic size={16} aria-hidden="true" className="text-ui-primary-ink" />
      {noRecording && <span className="text-[13.5px] text-ui-ink">{review.decision ? t(`aiSpeaking.decided.${review.decision}`) : t("aiSpeaking.ranOutSummary")}</span>}
      {review.attempt_no ? <span className="text-[13.5px] text-ui-ink">{t("aiSpeaking.attemptN", { n: review.attempt_no })}</span> : null}
      {ai !== null && max !== null && <span className="text-[13.5px] text-ui-ink-soft">{t("aiSpeaking.aiScore", { score: `${pointsText(ai)}/${pointsText(max)}` })}</span>}
      {review.status === "failed" && ai === null && <span className="text-[13.5px] text-ui-ink-soft">{t("aiSpeaking.aiNotScored")}</span>}
      {review.status === "pending" && <span className="text-[13.5px] text-ui-ink-soft">{t("aiSpeaking.recordingPending")}</span>}
      <Link to={href} className={btnClass("quiet", "sm") + " ms-auto"}>{noRecording ? (review.decision ? t("aiSpeaking.changeDecision") : t("aiSpeaking.decide_open")) : t("aiSpeaking.openReview")}</Link>
    </div>
  );
}
