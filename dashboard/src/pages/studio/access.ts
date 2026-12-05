import { useFeature } from "@/lib/features";
import { usePermissions } from "@/lib/permissions";

/** The permission every studio API checks for reading (backend interactive/permissions.py, LectureStudioPermission). */
export const STUDIO_READ_PERMISSION = "courses.view_lecture";

/**
 * May this user open the lecture studio? The same rule as the studio itself: the `lecture_studio` feature
 * (StudioRoute, and every studio API answers 404 without it), the library area (StudioRoute's RequireArea) and
 * the studio APIs' read permission. Entry points outside the studio ("Open in studio") show only when this holds.
 */
export function useCanOpenStudio(): boolean {
  const on = useFeature("lecture_studio");
  const { can, canArea } = usePermissions();
  return on && canArea("library") && can(STUDIO_READ_PERMISSION);
}

/** "+ New question" in the studio's Add question window: the studio is on and the user may add bank questions. */
export function useCanCreateBankQuestion(): boolean {
  const on = useFeature("lecture_studio");
  const { can } = usePermissions();
  return on && can("courses.add_question");
}
