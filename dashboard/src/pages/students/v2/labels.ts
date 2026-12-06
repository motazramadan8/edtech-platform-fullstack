/** Labels and small rules of the redesigned Students screens (the same values the current screens use). */
import { t } from "@/i18n";
import type { ChipTone } from "@/components/kit/ui";
import type { PendingStudent, Student, StudentStatus } from "@/types";

/** The same rule as the current list (StudentsPage.tsx): the server's status, else the flags. */
export function studentStatus(s: Student): StudentStatus {
  return s.status ?? (s.is_suspended ? "suspended" : s.is_approved ? "approved" : "pending");
}

export const STATUS: Record<StudentStatus | "rejected", { tone: ChipTone; label: () => string }> = {
  pending: { tone: "warn", label: () => t("students.pendingReview") },
  approved: { tone: "good", label: () => t("students.approved") },
  suspended: { tone: "bad", label: () => t("students.suspended") },
  rejected: { tone: "bad", label: () => t("studentActions.rejected") },
};

export const GRADES: Record<string, () => string> = {
  "1": () => t("studentsV2.grade1"), "2": () => t("studentsV2.grade2"), "3": () => t("studentsV2.grade3"),
};
export const GENDERS: Record<string, () => string> = { M: () => t("studentsV2.male"), F: () => t("studentsV2.female") };
export const DAYS: Record<string, () => string> = {
  sat: () => t("studentsV2.sat"), sun: () => t("studentsV2.sun"), mon: () => t("studentsV2.mon"), tue: () => t("studentsV2.tue"),
  wed: () => t("studentsV2.wed"), thu: () => t("studentsV2.thu"), fri: () => t("studentsV2.fri"),
};
export const TRACKS: Record<PendingStudent["track"], () => string> = {
  SCHOOL: () => t("studentProfile.trackSchool"), IG: () => t("studentProfile.trackIG"), ADULT: () => t("studentProfile.trackAdult"),
};

export const label = (map: Record<string, () => string>, v: string | null | undefined) => (v ? map[v]?.() ?? v : v);

const API_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";

/** A document's address, as the current list builds it. */
export function mediaUrl(path: string | null | undefined) {
  if (!path) return null;
  if (path.startsWith("http")) return path;
  return `${API_URL}${path.startsWith("/") ? "" : "/"}${path}`;
}

/** Initial for the avatar. */
export const initial = (name: string | null | undefined) => name?.trim()?.[0] ?? "?";
