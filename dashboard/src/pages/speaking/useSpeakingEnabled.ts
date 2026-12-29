import { useFeature } from "@/lib/features";

/**
 * The AI Speaking Reviewer is on for this client (the signed feature `ai_speaking`). One place for the check, so the
 * screens that offer a Speaking question type or link to its pages do not each carry their own: with it off nothing
 * Speaking is drawn and no Speaking call is made.
 */
export function useSpeakingEnabled(): boolean {
  return useFeature("ai_speaking");
}
