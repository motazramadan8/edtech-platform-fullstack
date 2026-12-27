import { expect, it } from "vitest";
import { t } from "@/i18n";
import { speakingDraft, speakingProblem } from "./speakingDraft";

it("a text needs a letter or a digit, in any language", () => {
  const of = (reference_text: string) => speakingProblem({ ...speakingDraft(null), reference_text });
  for (const bad of ["...", "؟!", "👍"]) expect(of(bad), bad).toBe(t("aiSpeaking.errorNoWords"));
  expect(of("  ")).toBe(t("aiSpeaking.errorReference"));
  for (const good of ["Hi.", "أهلاً", "7", "é"]) expect(of(good), good).toBeNull();
});
