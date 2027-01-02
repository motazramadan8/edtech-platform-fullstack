/** What the editor holds for the question photo until the question is saved (see QuestionImageField). */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const IMAGE_MAX_MB = 8; // the server's UPLOAD_MAX_IMAGE_MB default; the server stays the real check

export const IMAGE_ALT_MAX = 200; // Question.image_alt

export interface ImageChange { file: File | null; removed: boolean }
export const NO_IMAGE_CHANGE: ImageChange = { file: null, removed: false };

/**
 * The body that sets (a file, with its description) or removes (null) the photo: a multipart PATCH of its own, because
 * the nested choices cannot travel as multipart. The two go together, so a refused photo leaves the saved photo with
 * its own description. An empty `image` clears both, as for a course cover.
 */
export function imageBody(file: File | null, alt: string): FormData {
  const body = new FormData();
  body.append("image", file ?? "");
  if (file) body.append("image_alt", alt.trim());
  return body;
}
