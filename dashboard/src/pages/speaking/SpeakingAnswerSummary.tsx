/** A SPEAKING answer inside the grading screen: its AI points and the way to the full review (screen 59). */
import { Link } from "react-router-dom";
import { Mic } from "lucide-react";
import { t } from "@/i18n";
import { btnClass } from "@/components/kit/styles";
import { CRITERIA, type SpeakingReview } from "@/services/speakingApi";

export function SpeakingAnswerSummary({ review, href }: { review: SpeakingReview; href: string }) {
  const ai = CRITERIA.reduce((n, c) => n + review.ai_points[c], 0);
  const max = CRITERIA.reduce((n, c) => n + review.criteria_max[c], 0);
  return (
    <div data-speaking-answer className="flex flex-wrap items-center gap-3 rounded-xl border border-ui-line bg-ui-sunken px-3.5 py-3">
      <Mic size={16} aria-hidden="true" className="text-ui-primary-ink" />
      <span className="text-[13.5px] text-ui-ink">{t("aiSpeaking.attemptOf", { n: review.attempt_no, total: review.max_attempts })}</span>
      <span className="text-[13.5px] text-ui-ink-soft">{t("aiSpeaking.aiScore", { score: `${ai}/${max}` })}</span>
      <Link to={href} className={btnClass("quiet", "sm") + " ms-auto"}>{t("aiSpeaking.openReview")}</Link>
    </div>
  );
}
