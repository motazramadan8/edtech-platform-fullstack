import { useFlag } from "@/lib/flags";
import { useSpeakingEnabled } from "./useSpeakingEnabled";

/** Correct pronunciation and rhythm is on (flag pronunciation_reference, with the feature ai_speaking): a Speaking question
 *  is then edited on its own page. One place for the check, like useSpeakingEnabled. */
export function usePronunciationGuide(): boolean {
  const flag = useFlag("pronunciation_reference");
  return useSpeakingEnabled() && flag;
}
