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

/* The same limits and price wording as the current builder (CourseBuilderPage.tsx). */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const MAX_IMAGE_MB = 8; // backend UPLOAD_MAX_IMAGE_MB default

export function formatPrice(price: string | number | null | undefined) {
  const n = Number(price ?? 0);
  return n > 0 ? `${n.toLocaleString("en-EG", { maximumFractionDigits: 2 })} EGP` : "Free";
}
