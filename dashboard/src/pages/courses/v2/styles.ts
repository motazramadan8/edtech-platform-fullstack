/**
 * Class names and labels shared by the redesigned course builder's parts. Colours only through the redesign
 * tokens (bg-ui-*, text-ui-*), which resolve inside StaffSurface.
 */
import { ClipboardList, FileText, Folder, Video } from "lucide-react";
import { t } from "@/i18n";
import type { Kind } from "@/types/library";

// the buttons, inputs and focus ring are the shared staff kit's now (moved unchanged)
export { btnClass, FOCUS, INPUT, type Tone } from "@/components/kit/styles";

export const KIND_ICON: Record<Kind, typeof Folder> = { module: Folder, lecture: Video, document: FileText, assessment: ClipboardList };

export const kindLabel = (kind: Kind) => t(`courseBuilderV2.kind.${kind}`);

/** A row's kind as the board names it: video lesson, PDF file, exam or quiz (design fix plan PR 14). */
export function rowKindLabel(kind: Kind, item: { video_source?: unknown; assessment_type?: unknown; content_type?: unknown }): string {
  if (kind === "lecture" && item.video_source && item.video_source !== "NONE") return t("courseBuilderV2.kindVideo");
  if (kind === "assessment" && item.assessment_type === "QUIZ") return t("courseBuilderV2.kindQuiz");
  if (kind === "assessment" && item.assessment_type === "EXAM") return t("courseBuilderV2.kindExam");
  if (kind === "document" && item.content_type === "application/pdf") return t("courseBuilderV2.kindPdf");
  return kindLabel(kind);
}

/** Seconds as the player shows them: m:ss, or h:mm:ss from an hour. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** A file size in KB / MB (one decimal), Latin digits. */
export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/* The same limits and price wording as the current builder (CourseBuilderPage.tsx). */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const MAX_IMAGE_MB = 8; // backend UPLOAD_MAX_IMAGE_MB default

export function formatPrice(price: string | number | null | undefined) {
  const n = Number(price ?? 0);
  return n > 0 ? `${n.toLocaleString("en-EG", { maximumFractionDigits: 2 })} EGP` : t("courseBuilder.free");
}
