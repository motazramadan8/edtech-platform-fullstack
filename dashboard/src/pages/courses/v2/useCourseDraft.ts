/** The course's details and price as one draft, saved with exactly the PATCH the current "Save details" sends. */
import { useState } from "react";
import { t } from "@/i18n";
import { useUpdateCourseMutation } from "@/services/coursesApi";
import { apiErrorMessage } from "@/services/libraryApi";
import type { Course } from "@/types";

export interface Draft {
  title: string; description: string; price: string; level: string; order: string;
}

const fromCourse = (c: Course): Draft => ({
  title: c.title, description: c.description ?? "", price: String(Number(c.price ?? 0)),
  level: c.english_level ? String(c.english_level) : "", order: String(c.order ?? 0),
});

/** The course's editable fields; reset whenever the server copy changes (as the current editor's key does). */
export function useCourseDraft(course: Course | undefined) {
  const [state, setState] = useState<{ stamp?: string; draft?: Draft }>({});
  if (course && state.stamp !== course.updated_at) setState({ stamp: course.updated_at, draft: fromCourse(course) });
  const draft = state.stamp === course?.updated_at ? state.draft : course ? fromCourse(course) : undefined;
  const [update, { isLoading: saving }] = useUpdateCourseMutation();

  const priceNum = Number(draft?.price);
  const priceError = !draft ? null
    : draft.price.trim() === "" || Number.isNaN(priceNum) ? t("courseBuilderV2.priceNumber")
      : priceNum < 0 ? t("courseBuilderV2.priceNegative") : null;
  const dirty = !!course && !!draft && (draft.title !== course.title || draft.description !== (course.description ?? "")
    || priceNum !== Number(course.price ?? 0) || draft.level !== (course.english_level ? String(course.english_level) : "")
    || draft.order !== String(course.order ?? 0));

  const set = (patch: Partial<Draft>) => setState((s) => ({ ...s, draft: { ...(s.draft as Draft), ...patch } }));

  /** Throws a message for the caller to show; resolves on success. */
  async function save() {
    if (!course || !draft) return;
    if (!draft.title.trim()) throw new Error(t("courseBuilder.titleIsRequired"));
    if (priceError) throw new Error(priceError);
    try {
      await update({
        id: course.id, title: draft.title.trim(), description: draft.description, price: priceNum.toFixed(2),
        english_level: draft.level ? Number(draft.level) : null, order: Number(draft.order) || 0,
      } as never).unwrap();
    } catch (e) {
      throw new Error(apiErrorMessage(e), { cause: e });
    }
  }

  return { draft, set, dirty, saving, save, priceError, priceNum };
}

export type CourseDraft = ReturnType<typeof useCourseDraft>;
